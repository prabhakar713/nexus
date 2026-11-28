import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import { runFleetStart } from '../src/commands/fleet-write.js';
import { appendUnderLock } from '../src/fleet/ledger.js';
import {
  defaultBaselineCheck, errorCode, nodeFs, normalizeBaselineReport, RETRY_PAUSE_MS, RETRY_PAUSES, withRetry, type FsPort,
} from '../src/fleet/ports.js';
import { Refusal } from '../src/fleet/refusal.js';
import { REPO_ROOT } from './phase3-helpers.js';
import { ENG1, NOW, fixedDeps, ledgerLines, ledgerText, makeFleet } from './fleet-helpers.js';

/** An fs whose calls can fail on demand (antivirus-locked files, a network share). `sleeps` records the retry pauses; nobody really sleeps. */
function flaky(over: Partial<FsPort> = {}): { fs: FsPort; sleeps: number[]; calls: Record<string, number> } {
  const sleeps: number[] = [];
  const calls: Record<string, number> = {};
  const count = (k: string): void => { calls[k] = (calls[k] ?? 0) + 1; };
  const fs: FsPort = {
    ...nodeFs,
    appendFileSync: (f, d) => { count('append'); (over.appendFileSync ?? nodeFs.appendFileSync)(f, d); },
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'appendFileSync')),
    sleepSync: (ms) => { sleeps.push(ms); },
  } as FsPort;
  return { fs, sleeps, calls };
}
const err = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

const start = (dir: string, fs: FsPort) => runFleetStart({ fleet: dir, service: 'shared-lib-core', ticket: 'T1', actor: ENG1, now: NOW }, { ...fixedDeps(), fs });

describe('retry of antivirus-locked appends (F4 section 4.3)', () => {
  it('withRetry: 3 retries with 200 ms pauses for EBUSY, EPERM and EACCES; others are not retried', () => {
    expect([RETRY_PAUSES, RETRY_PAUSE_MS]).toEqual([3, 200]);
    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      const { fs, sleeps } = flaky();
      let n = 0;
      expect(withRetry(fs, () => { if (++n < 4) throw err(code); return 'done'; })).toBe('done');
      expect(n).toBe(4);
      expect(sleeps).toEqual([200, 200, 200]);
    }
    const { fs, sleeps } = flaky();
    let n = 0;
    expect(() => withRetry(fs, () => { n++; throw err('ENOSPC'); })).toThrow();
    expect(n).toBe(1);
    expect(sleeps).toEqual([]);
    n = 0;
    expect(() => withRetry(fs, () => { n++; throw err('EBUSY'); })).toThrow();
    expect(n).toBe(4);
  });

  it('an append that fails twice with EBUSY and then works writes exactly one line', async () => {
    const dir = makeFleet(1);
    let fails = 2;
    const { fs, sleeps } = flaky({ appendFileSync: (f, d) => { if (fails-- > 0) throw err('EBUSY'); nodeFs.appendFileSync(f, d); } });
    const r = await start(dir, fs);
    expect(r.exitCode).toBe(0);
    expect(sleeps).toEqual([200, 200]);
    expect(ledgerLines(dir).length).toBe(2);
    expect(existsSync(path.join(dir, 'ledger.lock'))).toBe(false);
  });

  it('an append that keeps failing: LEDGER_WRITE_FAILED after 3 retries, the ledger is unchanged, the lock is removed', async () => {
    const dir = makeFleet(1);
    const before = ledgerText(dir);
    const { fs, sleeps, calls } = flaky({ appendFileSync: () => { throw err('EPERM'); } });
    const r = await start(dir, fs);
    expect(r.exitCode).toBe(2);
    expect((r.stdout as { code: string }).code).toBe('LEDGER_WRITE_FAILED');
    expect(sleeps).toEqual([200, 200, 200]);
    expect(calls.append).toBe(4);
    expect(ledgerText(dir)).toBe(before);
    expect(existsSync(path.join(dir, 'ledger.lock'))).toBe(false);
  });

  it('a non-retryable error is not retried', async () => {
    const dir = makeFleet(1);
    const { fs, sleeps, calls } = flaky({ appendFileSync: () => { throw err('ENOSPC'); } });
    const r = await start(dir, fs);
    expect((r.stdout as { code: string }).code).toBe('LEDGER_WRITE_FAILED');
    expect(calls.append).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('an append that reports EBUSY after the data was in fact written is not repeated', async () => {
    const dir = makeFleet(1);
    let first = true;
    const { fs } = flaky({ appendFileSync: (f, d) => { nodeFs.appendFileSync(f, d); if (first) { first = false; throw err('EBUSY'); } } });
    const r = await start(dir, fs);
    expect(r.exitCode).toBe(0);
    expect(ledgerLines(dir).length).toBe(2);
  });

  it('the post-append re-read must see the line: a store that drops it is LEDGER_WRITE_FAILED', async () => {
    const dir = makeFleet(1);
    const file = path.join(dir, 'ledger.jsonl');
    const { fs } = flaky({ appendFileSync: () => { /* silently dropped (a faulty share) */ } });
    const r = await start(dir, fs);
    expect(r.exitCode).toBe(2);
    expect((r.stdout as { code: string }).code).toBe('LEDGER_WRITE_FAILED');
    expect(readFileSync(file, 'utf8')).toBe(ledgerText(dir));
    expect(ledgerLines(dir).length).toBe(1);
  });

  it('a ledger whose last line has no newline gets one before the new line', async () => {
    const dir = makeFleet(1);
    const file = path.join(dir, 'ledger.jsonl');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\n$/, ''));
    const r = await start(dir, nodeFs);
    expect(r.exitCode).toBe(0);
    expect(ledgerLines(dir).length).toBe(2);
    expect(ledgerText(dir).endsWith('\n')).toBe(true);
  });

  it('a stale lock (older than 10 minutes) is reported but never removed', async () => {
    const dir = makeFleet(1);
    const lock = path.join(dir, 'ledger.lock');
    writeFileSync(lock, 'old\n');
    const { fs } = flaky({ statSync: () => ({ mtimeMs: Date.now() - 11 * 60 * 1000, size: 4 }) });
    const r = await start(dir, fs);
    expect(r.exitCode).toBe(2);
    const out = r.stdout as { code: string; message: string; stale: boolean };
    expect(out.code).toBe('LEDGER_LOCKED');
    expect(out.stale).toBe(true);
    expect(out.message).toMatch(/10 minutes/);
    expect(existsSync(lock)).toBe(true);
  });

  it('a lock that cannot be created for another reason is LEDGER_WRITE_FAILED', async () => {
    const dir = makeFleet(1);
    const { fs } = flaky({ writeFileSync: () => { throw err('EACCES'); } });
    const r = await start(dir, fs);
    expect((r.stdout as { code: string }).code).toBe('LEDGER_WRITE_FAILED');
  });
});

describe('F4-A12 forbidden content on append', () => {
  const plan = (data: Record<string, unknown>) => (): { entries: Array<{ ts: string; actor: string; event: string; service: string; data: Record<string, unknown> }> } =>
    ({ entries: [{ ts: '2026-12-01T00:00:00.000Z', actor: ENG1, event: 'approval.record', service: 'cards-api', data }] });

  it('a data key named token is refused and the file is unchanged', () => {
    const dir = makeFleet(19);
    const before = ledgerText(dir);
    expect(() => appendUnderLock(dir, { fs: nodeFs, plan: plan({ gate: 'G2', token: 'x' }) })).toThrowError(expect.objectContaining({ code: 'LEDGER_FORBIDDEN_CONTENT' }));
    expect(ledgerText(dir)).toBe(before);
    expect(existsSync(path.join(dir, 'ledger.lock'))).toBe(false);
  });

  it('a 400-character string is refused and the file is unchanged', () => {
    const dir = makeFleet(19);
    const before = ledgerText(dir);
    let caught: unknown;
    try { appendUnderLock(dir, { fs: nodeFs, plan: plan({ gate: 'x'.repeat(400) }) }); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(Refusal);
    expect((caught as Refusal).code).toBe('LEDGER_FORBIDDEN_CONTENT');
    expect(ledgerText(dir)).toBe(before);
  });

  it('verify of a chained ledger that already holds such content reports a warning (exit 0), not a refusal', async () => {
    const dir = makeFleet(19);
    const last = ledgerLines(dir).at(-1)!;
    const e: Record<string, unknown> = {
      v: 1, seq: 20, ts: '2026-12-01T00:00:00.000Z', actor: ENG1, event: 'approval.record', service: 'cards-api', prev: last.hash,
      data: { gate: 'G2', role: 'service-owner', scope: 'plan', approver: 'synthetic.serviceowner', approvalRef: 'A', decision: 'approved', token: 'x' },
    };
    e.hash = sha256Hex(canonicalJson(e));
    writeFileSync(path.join(dir, 'ledger.jsonl'), ledgerText(dir) + canonicalJson(e) + '\n');
    const { verifyFleet } = await import('../src/fleet/status.js');
    const { doc, exitCode } = verifyFleet(dir, nodeFs, { anchor: String(e.hash) });
    expect(exitCode).toBe(0);
    expect(doc.warnings.map((w) => w.code)).toContain('LEDGER_FORBIDDEN_CONTENT');
  });
});

describe('the baseline port', () => {
  it('normalizeBaselineReport understands the nexus-baseline-check document', () => {
    expect(normalizeBaselineReport({ verdict: 'READY', complete: true, unmet: [] })).toEqual({ available: true, verdict: 'READY', complete: true, unmet: [] });
    expect(normalizeBaselineReport({
      verdict: 'NOT_READY', complete: false, unmet: ['BL-02'], requirements: [{ id: 'BL-02', code: 'INTERVIEW_INCOMPLETE', status: 'unmet' }],
    })).toEqual({ available: true, verdict: 'NOT_READY', complete: false, unmet: [{ id: 'BL-02', code: 'INTERVIEW_INCOMPLETE' }] });
    expect(normalizeBaselineReport({ verdict: 'MAYBE' })).toBeNull();
    expect(normalizeBaselineReport('x')).toBeNull();
  });

  it('the default port fails closed while src/baseline/check.ts is not part of the tree', async () => {
    const present = existsSync(path.join(REPO_ROOT, 'src', 'baseline', 'check.ts'));
    const r = await defaultBaselineCheck({ serviceDir: '/nonexistent/svc', evidenceDir: '/nonexistent/evidence' });
    if (!present) expect(r).toEqual({ available: false, reason: 'baseline check unavailable' });
    else expect(typeof r.available).toBe('boolean');
  });

  it('errorCode reads a string code only', () => {
    expect(errorCode(err('EBUSY'))).toBe('EBUSY');
    expect(errorCode(new Error('x'))).toBeUndefined();
    expect(errorCode(null)).toBeUndefined();
  });
});
