import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compareEvidence } from '../src/baseline/compare.js';
import { FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, copyFixture, fixturePath, seedsIn, snapshotTree, tempDir, toCrlf, treeChangesSince, withBom } from './phase3-helpers.js';
import { baselineCli, jsonOf, mutateJson, readJson, readyEvidence, writeJson } from './baseline-support.js';

// T42 F2: `nexus compare` (SPEC 2.6, acceptance F2-A30..A41).

const sha = (c: string): string => c.repeat(64);

interface Res { id: string; status?: number; headers?: string[]; bodySha256?: string; durationMs?: number }
function results(label: 'old' | 'new', list: Res[], over: Record<string, unknown> = {}): any {
  return {
    schema: 1, kind: 'nexus-scenario-results', service: 'svc',
    runtime: label === 'old' ? { label, nodeVersion: '18.19.1', nodeMajor: 18 } : { label, nodeVersion: '24.1.0', nodeMajor: 24 },
    recordedAt: '2026-11-20T10:00:00.000Z', harness: 'h',
    results: list.map((r) => ({ id: r.id, status: r.status ?? 200, headers: r.headers ?? ['content-type'], bodySha256: r.bodySha256 ?? sha('a'), durationMs: r.durationMs ?? 10 })),
    ...over,
  };
}
function pair(old: Res[], neu: Res[], scenarios?: string[]): { oldFile: string; newFile: string; scenariosFile?: string } {
  const dir = tempDir('nx-cmp-');
  const oldFile = path.join(dir, 'old.json'), newFile = path.join(dir, 'new.json');
  writeJson(oldFile, results('old', old));
  writeJson(newFile, results('new', neu));
  let scenariosFile: string | undefined;
  if (scenarios) {
    scenariosFile = path.join(dir, 'scenarios.json');
    writeJson(scenariosFile, { schema: 1, kind: 'nexus-scenarios', scenarios: scenarios.map((id) => ({ id, title: `Title of ${id} must not leak`, kind: 'http', critical: false, tags: ['t'] })) });
  }
  return { oldFile, newFile, scenariosFile };
}
const run = (a: { oldFile: string; newFile: string; scenariosFile?: string }, extra: string[] = []) =>
  baselineCli(['compare', a.oldFile, a.newFile, ...(a.scenariosFile ? ['--scenarios', a.scenariosFile] : []), ...extra]);

describe('compare on the sample evidence', () => {
  it('F2-A30 old vs new with --scenarios: exit 1, the output deep-equals compare.expected.json', async () => {
    const ev = readyEvidence();
    const r = await baselineCli(['compare', path.join(ev, 'runs', 'old'), path.join(ev, 'runs', 'new'), '--scenarios', path.join(ev, 'baseline', 'scenarios.json')]);
    expect(r.exitCode).toBe(1);
    const expected = JSON.parse(readFileSync(fixturePath('evidence-sample', 'express-service-evidence', 'expected', 'compare.expected.json'), 'utf8'));
    expect(jsonOf(r)).toEqual(expected);
  });

  it('the same without --scenarios (the union of both files) gives the same entries', async () => {
    const ev = readyEvidence();
    const r = await baselineCli(['compare', path.join(ev, 'runs', 'old'), path.join(ev, 'runs', 'new')]);
    expect(jsonOf(r)).toEqual(JSON.parse(readFileSync(fixturePath('evidence-sample', 'express-service-evidence', 'expected', 'compare.expected.json'), 'utf8')));
  });

  it('the files themselves can be given instead of the folders; summary has all seven keys; verdict FINDINGS and incomplete', async () => {
    const ev = readyEvidence();
    const r = await baselineCli(['compare', path.join(ev, 'runs', 'old', 'scenario-results.json'), path.join(ev, 'runs', 'new', 'scenario-results.json')]);
    const out = jsonOf(r);
    expect(Object.keys(out.summary)).toEqual(['same', 'different', 'missingOld', 'missingNew', 'missingBoth', 'unknown', 'timingWarnings']);
    expect(out).toMatchObject({ verdict: 'FINDINGS', complete: false, scenarioCount: 6 });
  });

  it('F2-A41 the output contains no scenario titles, no hashes and no header values', async () => {
    const ev = readyEvidence();
    const r = await baselineCli(['compare', path.join(ev, 'runs', 'old'), path.join(ev, 'runs', 'new'), '--scenarios', path.join(ev, 'baseline', 'scenarios.json')]);
    expect(r.stdout).not.toContain('bodySha256');
    expect(r.stdout).not.toMatch(/[0-9a-f]{64}/);
    for (const s of readJson(path.join(ev, 'baseline', 'scenarios.json')).scenarios) expect(r.stdout).not.toContain(s.title);
    for (const header of ['text/html', 'application/json', 'Express']) expect(r.stdout).not.toContain(header);
    // header NAMES appear only as headersAdded / headersRemoved
    expect(JSON.stringify(jsonOf(r).scenarios.filter((s: any) => s.headersAdded?.length))).toContain('keep-alive');
  });

  it('is deterministic (two runs, byte-identical stdout) and never writes in either evidence folder', async () => {
    const ev = readyEvidence();
    const before = snapshotTree(ev);
    const args = ['compare', path.join(ev, 'runs', 'old'), path.join(ev, 'runs', 'new')];
    const a = await baselineCli(args), b = await baselineCli(args);
    expect(b.stdout).toBe(a.stdout);
    expect(treeChangesSince(before, ev)).toEqual([]);
  });
});

describe('compare: results', () => {
  it('F2-A31 all-same inputs (new = old but nodeMajor 24): exit 0, CLEAN, complete true', async () => {
    const list = [{ id: 'SC-001' }, { id: 'SC-002', status: 202 }];
    const r = await run(pair(list, list, ['SC-001', 'SC-002']));
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r)).toMatchObject({ verdict: 'CLEAN', complete: true, summary: { same: 2, different: 0, timingWarnings: 0 } });
  });

  it('F2-A32 the same file twice: exit 2 RUNTIME_MISMATCH', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const r = await baselineCli(['compare', p.oldFile, p.oldFile]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('RUNTIME_MISMATCH');
    expect(r.stdout).toBe('');
  });

  it('a new runtime that is not Node 24 needs --expect-new (accepted with --expect-new 22, refused otherwise)', async () => {
    const dir = tempDir('nx-cmp-');
    writeJson(path.join(dir, 'old.json'), results('old', [{ id: 'SC-001' }]));
    writeJson(path.join(dir, 'new.json'), results('new', [{ id: 'SC-001' }], { runtime: { label: 'new', nodeVersion: '22.12.0', nodeMajor: 22 } }));
    const refused = await baselineCli(['compare', path.join(dir, 'old.json'), path.join(dir, 'new.json')]);
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain('RUNTIME_MISMATCH');
    const ok = await baselineCli(['compare', path.join(dir, 'old.json'), path.join(dir, 'new.json'), '--expect-new', '22']);
    expect(ok.exitCode).toBe(0);
    expect(jsonOf(ok).new).toEqual({ nodeVersion: '22.12.0', nodeMajor: 22 });
  });

  it('F2-A33 results of different services: exit 2 SERVICE_MISMATCH', async () => {
    const dir = tempDir('nx-cmp-');
    writeJson(path.join(dir, 'old.json'), results('old', [{ id: 'SC-001' }]));
    writeJson(path.join(dir, 'new.json'), results('new', [{ id: 'SC-001' }], { service: 'other' }));
    const r = await baselineCli(['compare', path.join(dir, 'old.json'), path.join(dir, 'new.json')]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('SERVICE_MISMATCH');
  });

  it('F2-A34 a result with a body key carrying the seed: exit 2 FORBIDDEN_FIELD; the seed is absent from stdout, stderr and the audit log', async () => {
    const ev = readyEvidence();
    const poisoned = readJson(path.join(ev, 'runs', 'new', 'scenario-results.json'));
    poisoned.results[2].body = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E;
    writeJson(path.join(ev, 'runs', 'new', 'scenario-results.json'), poisoned);
    const audit = path.join(tempDir('nx-audit-'), 'audit.jsonl');
    const r = await baselineCli(['compare', path.join(ev, 'runs', 'old'), path.join(ev, 'runs', 'new'), '--audit-log', audit]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FORBIDDEN_FIELD');
    expect(r.stderr).toContain('"body"');
    expect(r.stdout).toBe('');
    expect(seedsIn({ stdout: r.stdout, stderr: r.stderr, audit: readFileSync(audit, 'utf8') })).toEqual([]);
  });

  it.each(['bodyText', 'headerValues', 'url', 'env', 'cookie', 'authorization', 'unknownField'])('FORBIDDEN_FIELD for the key %s inside a result (key named, value never)', async (key) => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const doc = readJson(p.newFile);
    doc.results[0][key] = 'VALUE-THAT-MUST-NOT-APPEAR';
    writeJson(p.newFile, doc);
    const r = await run(p);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FORBIDDEN_FIELD');
    expect(r.stderr).toContain(`"${key}"`);
    expect(r.stderr).not.toContain('VALUE-THAT-MUST-NOT-APPEAR');
  });

  it('FORBIDDEN_FIELD also for a forbidden top-level key; a key that is itself a secret is withheld', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const doc = readJson(p.oldFile);
    doc.env = { A: 'b' };
    writeJson(p.oldFile, doc);
    expect((await run(p)).stderr).toContain('FORBIDDEN_FIELD');
    const p2 = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const doc2 = readJson(p2.oldFile);
    doc2.results[0][FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E] = 1;
    writeJson(p2.oldFile, doc2);
    const r2 = await run(p2);
    expect(r2.stderr).toContain('FORBIDDEN_FIELD');
    expect(r2.stderr).toContain('<key withheld>');
    expect(seedsIn({ e: r2.stderr })).toEqual([]);
  });

  it('F2-A35 a bodySha256 of 63 characters: exit 2 SCHEMA (the path, not the value)', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001', bodySha256: 'a'.repeat(63) }]);
    const r = await run(p);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('SCHEMA');
    expect(r.stderr).toContain('results[0].bodySha256');
    expect(r.stderr).not.toContain('a'.repeat(63));
  });

  it.each([
    ['status 99', { status: 99 }], ['status 600', { status: 600 }], ['negative duration', { durationMs: -1 }], ['uppercase header', { headers: ['Content-Type'] }],
    ['a header with a value', { headers: ['content-type: text/html'] }], ['a bad id', { id: 'sc-1' }], ['uppercase hex', { bodySha256: 'A'.repeat(64) }],
  ])('SCHEMA for %s', async (_n, change) => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const doc = readJson(p.newFile);
    Object.assign(doc.results[0], change);
    writeJson(p.newFile, doc);
    const r = await run(p);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('SCHEMA');
  });

  it('status 0 (no response) is valid; a file with a wrong schema number, kind or missing runtime is SCHEMA; not JSON is NOT_JSON; too large is FILE_TOO_LARGE', async () => {
    expect((await run(pair([{ id: 'SC-001', status: 0 }], [{ id: 'SC-001', status: 200 }]))).exitCode).toBe(1);
    for (const change of [(d: any) => { d.schema = 2; }, (d: any) => { d.kind = 'x'; }, (d: any) => { delete d.runtime; }, (d: any) => { d.runtime.nodeMajor = 17; }]) {
      const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
      mutateJson(p.newFile, change);
      expect((await run(p)).stderr).toContain('SCHEMA');
    }
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    writeFileSync(p.newFile, '{oops');
    expect((await run(p)).stderr).toContain('NOT_JSON');
    writeFileSync(p.newFile, ' '.repeat(5 * 1024 * 1024 + 1));
    expect((await run(p)).stderr).toContain('FILE_TOO_LARGE');
    const missing = await baselineCli(['compare', p.oldFile, path.join(tempDir('nx-none-'), 'nothing')]);
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain('RESULTS_NOT_FOUND');
  });

  it('F2-A36 duplicate ids in one file: exit 2 DUPLICATE_ID', async () => {
    const r = await run(pair([{ id: 'SC-001' }, { id: 'SC-001' }], [{ id: 'SC-001' }]));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('DUPLICATE_ID');
    expect(r.stderr).toContain('SC-001');
  });

  it('F2-A37 timing: old 100 ms and new 300 ms warn; old 10 ms and new 40 ms (ratio 4, difference 30 < 50) does not', async () => {
    const r = await run(pair([{ id: 'SC-001', durationMs: 100 }, { id: 'SC-002', durationMs: 10 }, { id: 'SC-003', durationMs: 100 }, { id: 'SC-004', durationMs: 100 }],
      [{ id: 'SC-001', durationMs: 300 }, { id: 'SC-002', durationMs: 40 }, { id: 'SC-003', durationMs: 200 }, { id: 'SC-004', durationMs: 20 }]));
    const out = jsonOf(r);
    const t = (id: string) => out.scenarios.find((s: any) => s.id === id).timing;
    expect(t('SC-001')).toEqual({ oldMs: 100, newMs: 300, ratio: 3, warn: true });
    expect(t('SC-002')).toEqual({ oldMs: 10, newMs: 40, ratio: 4, warn: false });
    expect(t('SC-003')).toEqual({ oldMs: 100, newMs: 200, ratio: 2, warn: false }); // ratio must be ABOVE the limit
    expect(t('SC-004').warn).toBe(false); // faster
    expect(out.summary.timingWarnings).toBe(1);
    expect(r.exitCode).toBe(0); // a timing warning never changes the result or the verdict
    expect(out.verdict).toBe('CLEAN');
  });

  it('timing flags: --timing-ratio and --timing-min-ms move the thresholds; ratio is null for an old duration of 0 and warns on the absolute slowdown', async () => {
    const p = pair([{ id: 'SC-001', durationMs: 100 }, { id: 'SC-002', durationMs: 0 }, { id: 'SC-003', durationMs: 0 }], [{ id: 'SC-001', durationMs: 150 }, { id: 'SC-002', durationMs: 200 }, { id: 'SC-003', durationMs: 5 }]);
    const strict = jsonOf(await run(p, ['--timing-ratio', '1.2', '--timing-min-ms', '10']));
    expect(strict.scenarios[0].timing).toEqual({ oldMs: 100, newMs: 150, ratio: 1.5, warn: true });
    expect(strict.scenarios[1].timing).toEqual({ oldMs: 0, newMs: 200, ratio: null, warn: true });
    expect(strict.scenarios[2].timing).toEqual({ oldMs: 0, newMs: 5, ratio: null, warn: false });
    const loose = jsonOf(await run(p));
    expect(loose.scenarios[0].timing.warn).toBe(false);
    expect((await run(p, ['--timing-ratio', '0'])).exitCode).toBe(2);
    expect((await run(p, ['--timing-min-ms', 'x'])).exitCode).toBe(2);
  });

  it('F2-A38 only an ignored header differs (date): same; --ignore-header adds to the list', async () => {
    const p = pair([{ id: 'SC-001', headers: ['content-type', 'date', 'etag'] }, { id: 'SC-002', headers: ['content-type', 'x-trace'] }],
      [{ id: 'SC-001', headers: ['content-type', 'last-modified', 'set-cookie', 'x-request-id', 'content-length'] }, { id: 'SC-002', headers: ['content-type'] }]);
    let out = jsonOf(await run(p));
    expect(out.scenarios[0].result).toBe('same');
    expect(out.scenarios[1]).toMatchObject({ result: 'different', differences: ['headers'], headersAdded: [], headersRemoved: ['x-trace'] });
    out = jsonOf(await run(p, ['--ignore-header', 'X-Trace']));
    expect(out.scenarios[1].result).toBe('same');
    expect((await run(p, ['--ignore-header', 'bad header!'])).exitCode).toBe(2);
  });

  it('differences are sorted; status, headers and body can differ together', async () => {
    const out = jsonOf(await run(pair([{ id: 'SC-001', status: 200, headers: ['a'], bodySha256: sha('a') }], [{ id: 'SC-001', status: 500, headers: ['b', 'c'], bodySha256: sha('b') }])));
    expect(out.scenarios[0]).toEqual({
      id: 'SC-001', result: 'different', differences: ['body', 'headers', 'status'], status: { old: 200, new: 500 }, headersAdded: ['b', 'c'], headersRemoved: ['a'],
      timing: { oldMs: 10, newMs: 10, ratio: 1, warn: false },
    });
  });

  it('F2-A39 a scenario in --scenarios absent from both results is missing-both; with nothing different the verdict is INCONCLUSIVE (exit 1)', async () => {
    const r = await run(pair([{ id: 'SC-001' }], [{ id: 'SC-001' }], ['SC-001', 'SC-009']));
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(out.scenarios.find((s: any) => s.id === 'SC-009')).toEqual({ id: 'SC-009', result: 'missing-both' });
    expect(out).toMatchObject({ verdict: 'INCONCLUSIVE', complete: false });
    expect(out.summary.missingBoth).toBe(1);
  });

  it('missing-old and missing-new are told apart and are unproven (incomplete)', async () => {
    const out = jsonOf(await run(pair([{ id: 'SC-001' }, { id: 'SC-002' }], [{ id: 'SC-001' }, { id: 'SC-003' }])));
    expect(out.scenarios.map((s: any) => [s.id, s.result])).toEqual([['SC-001', 'same'], ['SC-002', 'missing-new'], ['SC-003', 'missing-old']]);
    expect(out).toMatchObject({ verdict: 'INCONCLUSIVE', complete: false });
  });

  it('F2-A40 a result id that is not in --scenarios is unknown-scenario: complete false (and the verdict cannot be CLEAN)', async () => {
    const r = await run(pair([{ id: 'SC-001' }, { id: 'SC-050' }], [{ id: 'SC-001' }, { id: 'SC-050', status: 500 }], ['SC-001']));
    const out = jsonOf(r);
    expect(out.scenarios.find((s: any) => s.id === 'SC-050')).toEqual({ id: 'SC-050', result: 'unknown-scenario' });
    expect(out.summary.unknown).toBe(1);
    expect(out.complete).toBe(false);
    expect(out.verdict).not.toBe('CLEAN');
    expect(r.exitCode).toBe(1);
  });

  it('--scenarios must be a valid scenarios file (SCHEMA) and its titles never reach the output', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }], ['SC-001']);
    const r = await run(p);
    expect(r.stdout).not.toContain('must not leak');
    writeJson(p.scenariosFile!, { schema: 1, kind: 'nexus-scenarios', scenarios: [{ id: 'SC-001', title: 'x', kind: 'http', critical: false, tags: [], request: 'POST /x' }] });
    const bad = await run(p);
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr).toContain('SCHEMA');
    const gone = await baselineCli(['compare', p.oldFile, p.newFile, '--scenarios', path.join(tempDir('nx-none-'), 'none.json')]);
    expect(gone.exitCode).toBe(2);
  });

  it('F2-A44 CRLF and BOM result files, paths with spaces and non-ASCII letters', async () => {
    const dir = path.join(tempDir('nx-cmp-'), 'r\u00e9sultats test');
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const oldText = toCrlf(readFileSync(p.oldFile, 'utf8'));
    const newText = withBom(toCrlf(readFileSync(p.newFile, 'utf8')));
    const { mkdirSync } = await import('node:fs');
    mkdirSync(dir, { recursive: true });
    const a = path.join(dir, 'old results.json'), b = path.join(dir, 'new \u00e9.json');
    writeFileSync(a, oldText);
    writeFileSync(b, newText);
    const r = await baselineCli(['compare', a, b]);
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r).verdict).toBe('CLEAN');
  });

  it('500 scenarios compare in well under a second', async () => {
    const list = Array.from({ length: 500 }, (_v, i) => ({ id: `SC-${String(i + 1).padStart(3, '0')}`, durationMs: 5 }));
    const p = pair(list, list);
    const t0 = Date.now();
    const r = await run(p);
    expect(r.exitCode).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(jsonOf(r).scenarioCount).toBe(500);
  });

  it('compareEvidence is a pure function usable by other commands', () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    expect(compareEvidence(p.oldFile, p.newFile).verdict).toBe('CLEAN');
  });
});

describe('compare --out', () => {
  it('writes the same JSON outside any project with wx; an existing file is refused; stdout is still printed', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const out = path.join(tempDir('nx-out-'), 'compare.json');
    const r = await run(p, ['--out', out]);
    expect(r.exitCode).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(r.stdout);
    const again = await run(p, ['--out', out]);
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('OUT_REFUSED');
    expect(readFileSync(out, 'utf8')).toBe(r.stdout);
  });

  it('--out inside a project directory (--project, or a folder up the path with a package.json) exits 2 and writes nothing', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const svc = copyFixture('express-service');
    const before = snapshotTree(svc);
    const a = await run(p, ['--out', path.join(svc, 'compare.json'), '--project', svc]);
    expect(a.exitCode).toBe(2);
    expect(a.stdout).toBe('');
    const b = await run(p, ['--out', path.join(svc, 'compare.json')]); // found through package.json
    expect(b.exitCode).toBe(2);
    expect(treeChangesSince(before, svc)).toEqual([]);
    expect(existsSync(path.join(svc, 'compare.json'))).toBe(false);
  });

  it('an invalid input writes no --out file (the output path is validated first, the file written last)', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const out = path.join(tempDir('nx-out-'), 'c.json');
    const r = await baselineCli(['compare', p.oldFile, p.oldFile, '--out', out]);
    expect(r.exitCode).toBe(2);
    expect(existsSync(out)).toBe(false);
  });

  it('a missing parent folder of --out is refused', async () => {
    const p = pair([{ id: 'SC-001' }], [{ id: 'SC-001' }]);
    const r = await run(p, ['--out', path.join(tempDir('nx-out-'), 'missing', 'c.json')]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('OUT_REFUSED');
  });
});
