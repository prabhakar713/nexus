import { describe, it, expect } from 'vitest';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  certifiedFleet, evidenceWithOutcomes, jsonl, journal, mem, MW, memCopy, memDeps, read, serviceCopy, NOW, STEWARD, OWNER, OUTCOMES_SERVICE,
} from './memory-helpers.js';
import { copyFixture, snapshotTree, treeChangesSince, tempDir, seedsIn, walkFiles, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_ENV_VALUE_DO_NOT_READ, FAKE_TOKEN_DO_NOT_READ } from './phase3-helpers.js';
import type { CliContext } from '../src/core/cmd.js';
import { registerMemory } from '../src/cli/register-memory.js';
import { runCli } from './cli-harness.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { validateFact } from '../src/memory/schema.js';

// T45: `nexus learn` (SPEC phase 3, section 5.6; F5-A06..A09, A11, A12, A20..A24, A27, A28, A34, A38).

const learn = (ev: string, mem_: string, extra: string[] = [], actor = STEWARD) => mem(['learn', ev, '--memory', mem_, '--actor', actor, '--now', NOW, ...extra]);

describe('learn: certification (F5-A06)', () => {
  it('NEGATIVE: a service that is not in the registry is UNKNOWN_SERVICE and nothing is written', async () => {
    const { fleetDir } = await certifiedFleet({ serviceName: 'some-other-service' });
    const d = memCopy();
    const ev = evidenceWithOutcomes();
    const snap = snapshotTree(d);
    const r = await learn(ev, d, ['--fleet', fleetDir]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('UNKNOWN_SERVICE');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('NEGATIVE: a registered service that is not certified is SERVICE_NOT_CERTIFIED', async () => {
    const { fleetDir } = await certifiedFleet({ finish: false });
    const d = memCopy();
    const snap = snapshotTree(d);
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir]);
    expect(r.json.code).toBe('SERVICE_NOT_CERTIFIED');
    expect(r.json.state).toBe('rolled-out');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('NEGATIVE: without --fleet the default policy refuses (FLEET_REQUIRED)', async () => {
    const d = memCopy();
    expect((await learn(evidenceWithOutcomes(), d)).json.code).toBe('FLEET_REQUIRED');
  });
  it('NEGATIVE: a certification head that is not in the ledger is CERTIFICATION_MISMATCH', async () => {
    const { fleetDir } = await certifiedFleet();
    const ev = evidenceWithOutcomes((o) => { o.certification.ledgerHeadSha256 = 'a'.repeat(64); });
    expect((await learn(ev, memCopy(), ['--fleet', fleetDir])).json.code).toBe('CERTIFICATION_MISMATCH');
  });
  it('a certification head equal to a real ledger entry is accepted', async () => {
    const { fleetDir } = await certifiedFleet();
    const head = readFileSync(path.join(fleetDir, 'ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).hash as string).at(-1)!;
    const ev = evidenceWithOutcomes((o) => { o.certification.ledgerHeadSha256 = head; });
    const r = await learn(ev, memCopy(), ['--fleet', fleetDir]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
  });
});

describe('learn: effects, idempotence, trust (F5-A07..A09, A11, A12, A24)', () => {
  it('F5-A07/A11: learn for a certified service appends journal seq 8 and merges the facts as EXPECTED.md says', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const svc = serviceCopy();
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir, '--service-dir', svc]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json).toMatchObject({ kind: 'nexus-learn', service: OUTCOMES_SERVICE, unchanged: false, journalSeq: 8, identityVerified: false });
    expect(r.json.added).toEqual(['EF-0005', 'PF-0005']);
    expect(r.json.confirmed).toEqual(['DO-0001', 'DO-0002', 'OC-0001', 'OC-0002']);
    expect(r.json.promoted).toEqual(['DO-0002', 'OC-0002']);
    const deps = jsonl(d, 'facts/deps.jsonl');
    const outs = jsonl(d, 'facts/outcomes.jsonl');
    expect(deps.find((f) => f.id === 'DO-0001').confirmations).toHaveLength(3);
    expect(deps.find((f) => f.id === 'DO-0002')).toMatchObject({ status: 'trusted', trustedBy: 'confirmations' });
    expect(outs.find((f) => f.id === 'OC-0001')).toMatchObject({ count: 4, status: 'trusted' });
    expect(outs.find((f) => f.id === 'OC-0002')).toMatchObject({ status: 'trusted', trustedBy: 'confirmations' });
    expect(outs.find((f) => f.id === 'OC-0002').services).toHaveLength(2);
    const pf = jsonl(d, 'facts/profiles.jsonl').find((f) => f.id === 'PF-0005');
    expect(pf).toMatchObject({ status: 'candidate', service: OUTCOMES_SERVICE });
    expect(pf.facts.frameworks).toEqual(['Express']);
    expect(jsonl(d, 'facts/effort.jsonl').find((f) => f.id === 'EF-0005')).toMatchObject({ status: 'candidate', engineerDays: 6.5 });
    expect(journal(d).at(-1)).toMatchObject({ seq: 8, event: 'learn.append', data: { service: OUTCOMES_SERVICE } });
    expect((await mem(['memory', 'verify', '--memory', d])).code).toBe(0);
  });
  it('without --service-dir the profile is skipped with the warning PROFILE_SKIPPED', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir]);
    expect(r.json.warnings.map((w: any) => w.code)).toContain('PROFILE_SKIPPED');
    expect(r.json.added).toEqual(['EF-0005']);
  });
  it('the profile carries inventory counts from the real inventory (names and numbers only)', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const svc = serviceCopy();
    await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir, '--service-dir', svc]);
    const pf = jsonl(d, 'facts/profiles.jsonl').find((f) => f.id === 'PF-0005');
    expect(pf.facts.inventoryCounts).toEqual({ 'http-route': 10, 'message-consumer': 0, 'scheduled-job': 0 });
  });
  it('F5-A08: the same evidence again is a no-op: exit 0, unchanged true, the folder byte-identical', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const ev = evidenceWithOutcomes();
    expect((await learn(ev, d, ['--fleet', fleetDir])).code).toBe(0);
    const snap = snapshotTree(d);
    const again = await learn(ev, d, ['--fleet', fleetDir]);
    expect(again.code).toBe(0);
    expect(again.json).toMatchObject({ unchanged: true, added: [], confirmed: [] });
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('F5-A09/A12 NEGATIVE: the same service with changed outcomes is SERVICE_ALREADY_LEARNED and confirmations do not change', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    expect((await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir])).code).toBe(0);
    const snap = snapshotTree(d);
    const changed = evidenceWithOutcomes((o) => { o.outcomes[0].label = 'url.parse replaced by URL'; });
    const r = await learn(changed, d, ['--fleet', fleetDir]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('SERVICE_ALREADY_LEARNED');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('F5-A24: after learn no fact carries a key outside the schema and none of the seeds appears in the memory folder', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir, '--service-dir', serviceCopy('secret-seed-service')]);
    for (const f of ['deps', 'outcomes', 'profiles', 'effort']) {
      for (const row of jsonl(d, `facts/${f}.jsonl`)) expect(validateFact(row).ok, JSON.stringify(row).slice(0, 200)).toBe(true);
    }
    const all: Record<string, string> = {};
    for (const rel of walkFiles(d).filter((r) => r !== 'EXPECTED.md')) all[rel] = readFileSync(path.join(d, rel), 'utf8');
    expect(seedsIn(all)).toEqual([]);
  });
});

describe('learn: proposals are created from three services (F5-A34, generated)', () => {
  it('three services fix NX-R003 by hand: one proposal RP-0001, not two on a re-run', async () => {
    const dir = path.join(tempDir('nx-mem-'), 'memory');
    expect((await mem(['memory', 'init', '--memory', dir, '--actor', STEWARD, '--now', '2026-11-01T00:00:00Z', '--service-owner', OWNER])).code).toBe(0);
    const names = ['svc-a', 'svc-b', 'svc-c'];
    const proposals: string[][] = [];
    for (const [i, n] of names.entries()) {
      const { fleetDir } = await certifiedFleet({ serviceName: n });
      const ev = evidenceWithOutcomes((o) => { o.service = n; o.dependencies = []; o.outcomes = [o.outcomes[0]]; });
      const r = await mem(['learn', ev, '--memory', dir, '--fleet', fleetDir, '--actor', STEWARD, '--now', `2026-11-0${i + 2}T00:00:00Z`]);
      expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
      proposals.push(r.json.proposals);
    }
    expect(proposals).toEqual([[], [], ['RP-0001']]);
    const p = JSON.parse(read(dir, 'proposals/RP-0001.json')) as any;
    expect(p).toMatchObject({ status: 'proposed', ruleId: 'NX-R003', supportingCount: 3, neverAutoApplied: true });
    const { fleetDir } = await certifiedFleet({ serviceName: 'svc-d' });
    const ev = evidenceWithOutcomes((o) => { o.service = 'svc-d'; o.dependencies = []; o.outcomes = [o.outcomes[0]]; });
    const r4 = await mem(['learn', ev, '--memory', dir, '--fleet', fleetDir, '--actor', STEWARD, '--now', '2026-11-06T00:00:00Z']);
    expect(r4.json.proposals).toEqual([]);
    expect((await mem(['memory', 'verify', '--memory', dir])).code).toBe(0);
  });
});

describe('learn: validation of the evidence (F5-A20..A23)', () => {
  const bad = async (edit: (o: Record<string, any>) => void) => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const snap = snapshotTree(d);
    const r = await learn(evidenceWithOutcomes(edit), d, ['--fleet', fleetDir]);
    expect(treeChangesSince(snap, d), 'nothing is written on a refusal').toEqual([]);
    return r;
  };
  it('F5-A20: the keys notes, diff and code are UNKNOWN_FIELD; the key name is reported, the value is not', async () => {
    for (const key of ['notes', 'diff', 'code']) {
      const r = await bad((o) => { o[key] = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E; });
      expect(r.code).toBe(2);
      expect(r.json.code).toBe('UNKNOWN_FIELD');
      expect(JSON.stringify(r.json.problems)).toContain(key);
      expect(seedsIn({ out: r.run.stdout, err: r.run.stderr })).toEqual([]);
    }
  });
  it('F5-A20: a nested unknown key and a verified tier are refused', async () => {
    expect((await bad((o) => { o.outcomes[0].snippet = 'x'; })).json.code).toBe('UNKNOWN_FIELD');
    expect((await bad((o) => { o.outcomes[0].tier = 'verified'; })).json.code).toBe('TIER_FORBIDDEN');
  });
  it('F5-A21: a label with a backtick, ${, ;, a newline, 81 characters, C:\\x or ../x is LABEL_REJECTED', async () => {
    for (const label of ['bad `tick`', 'has ${x}', 'semi;colon', 'line\nbreak', 'x'.repeat(81), 'C:\\x', '../x', 'a\\b']) {
      const r = await bad((o) => { o.outcomes[0].label = label; });
      expect(r.json.code, JSON.stringify(label)).toBe('LABEL_REJECTED');
    }
  });
  it('F5-A22: a label that is, or holds, the seeded secret is LABEL_REJECTED and the seed is nowhere in the output', async () => {
    for (const label of [FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, `see ${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E} here`]) {
      const r = await bad((o) => { o.outcomes[0].label = label; });
      expect(r.json.code).toBe('LABEL_REJECTED');
      expect(seedsIn({ out: r.run.stdout, err: r.run.stderr })).toEqual([]);
    }
  });
  it('F5-A23: a 40-character base64-looking label is LABEL_REJECTED', async () => {
    const r = await bad((o) => { o.outcomes[0].label = 'QWxhZGRpbjpvcGVuIHNlc2FtZVFsYWRkaW46b3Blbg0123'; });
    expect(r.json.code).toBe('LABEL_REJECTED');
  });
  it('NEGATIVE: baseline fromMajor different from outcomes fromMajor, a missing outcomes.json or baseline.json', async () => {
    expect((await bad((o) => { o.fromMajor = 16; })).json.code).toBe('FROM_MAJOR_MISMATCH');
    const { fleetDir } = await certifiedFleet();
    const empty = tempDir('nx-ev-');
    expect((await learn(empty, memCopy(), ['--fleet', fleetDir])).json.code).toBe('OUTCOMES_MISSING');
    const noBase = evidenceWithOutcomes();
    writeFileSync(path.join(noBase, 'baseline', 'baseline.json'), '{ not json');
    expect((await learn(noBase, memCopy(), ['--fleet', fleetDir])).code).toBe(2);
  });
  it('NEGATIVE: removed and replaced dependencies and failed tests are not learned (warning OUTCOME_NOT_LEARNED)', async () => {
    const { fleetDir } = await certifiedFleet();
    const ev = evidenceWithOutcomes((o) => {
      o.dependencies = [
        { package: 'left-pad', from: '1.3.0', to: '1.3.0', outcome: 'removed', testsPassedOnTarget: true },
        { package: 'moment', from: '2.29.0', to: '2.30.0', outcome: 'unchanged', testsPassedOnTarget: false },
      ];
    });
    const d = memCopy();
    const r = await learn(ev, d, ['--fleet', fleetDir]);
    expect(r.code).toBe(0);
    expect(r.json.warnings.filter((w: any) => w.code === 'OUTCOME_NOT_LEARNED')).toHaveLength(2);
  });
});

describe('learn: roles and locations (F5-A27, A28)', () => {
  it('F5-A27 NEGATIVE: an actor outside roles.steward is ACTOR_ROLE', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const snap = snapshotTree(d);
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir], 'some.engineer');
    expect(r.json.code).toBe('ACTOR_ROLE');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('F5-A28 NEGATIVE: memory inside the service directory, evidence inside the memory folder, memory inside a fleet service path', async () => {
    const { fleetDir } = await certifiedFleet();
    const svc = serviceCopy();
    const inSvc = path.join(svc, 'mem');
    cpSync(memCopy(), inSvc, { recursive: true });
    expect((await learn(evidenceWithOutcomes(), inSvc, ['--fleet', fleetDir, '--service-dir', svc])).json.code).toBe('MEMORY_INSIDE_PROJECT');

    const d = memCopy();
    const evInMem = path.join(d, 'evidence');
    cpSync(evidenceWithOutcomes(), evInMem, { recursive: true });
    expect((await learn(evInMem, d, ['--fleet', fleetDir])).json.code).toBe('EVIDENCE_LOCATION');
    const memInEv = path.join(evidenceWithOutcomes(), 'mem');
    cpSync(memCopy(), memInEv, { recursive: true });
    expect((await learn(path.dirname(memInEv), memInEv, ['--fleet', fleetDir])).json.code).toBe('MEMORY_INSIDE_PROJECT');

    const evInSvc = path.join(svc, 'evidence');
    cpSync(evidenceWithOutcomes(), evInSvc, { recursive: true });
    expect((await learn(evInSvc, memCopy(), ['--fleet', fleetDir, '--service-dir', svc])).json.code).toBe('EVIDENCE_LOCATION');
  });
  it('a held journal lock is LEDGER_LOCKED and nothing else changes', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    writeFileSync(path.join(d, 'journal.lock'), 'x');
    const snap = snapshotTree(d);
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir]);
    expect(r.json.code).toBe('LEDGER_LOCKED');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
});

describe('learn: uncertified services (F5-A38)', () => {
  it('--allow-uncertified is refused while memory.json policy.allowUncertified is false', async () => {
    const { fleetDir } = await certifiedFleet({ finish: false });
    const r = await learn(evidenceWithOutcomes(), memCopy(), ['--fleet', fleetDir, '--allow-uncertified']);
    expect(r.json.code).toBe('UNCERTIFIED_NOT_ALLOWED');
  });
  it('when the policy allows it the facts are uncertified candidates and never count as confirmations', async () => {
    const { fleetDir } = await certifiedFleet({ finish: false });
    const d = memCopy();
    const cfg = JSON.parse(read(d, 'memory.json')) as any;
    cfg.policy.allowUncertified = true;
    writeFileSync(path.join(d, 'memory.json'), JSON.stringify(cfg, null, 2));
    const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir, '--allow-uncertified']);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json.promoted).toEqual([]);
    const created = [...jsonl(d, 'facts/outcomes.jsonl'), ...jsonl(d, 'facts/deps.jsonl')].filter((f) => f.uncertified === true);
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((f) => f.status === 'candidate')).toBe(true);
    expect(jsonl(d, 'facts/outcomes.jsonl').find((f) => f.id === 'OC-0002').services).toHaveLength(1);
    expect((await mem(['memory', 'verify', '--memory', d])).code).toBe(0);
  });
});

describe('F5-A34 egress: a canary in the memory content refuses the write', () => {
  it('NEXUS_CANARIES holding a label of the evidence is LABEL_REJECTED and nothing is written', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const snap = snapshotTree(d);
    const saved = process.env.NEXUS_CANARIES;
    process.env.NEXUS_CANARIES = 'WHATWG';
    try {
      const r = await learn(evidenceWithOutcomes(), d, ['--fleet', fleetDir]);
      expect(r.code).toBe(2);
      expect(r.json.code).toBe('LABEL_REJECTED');
    } finally {
      if (saved === undefined) delete process.env.NEXUS_CANARIES; else process.env.NEXUS_CANARIES = saved;
    }
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
});

describe('the audit log never holds a seed', () => {
  it('learn, similar and suggest with --audit-log on the secret-seed service', async () => {
    const { fleetDir } = await certifiedFleet();
    const d = memCopy();
    const audit = path.join(tempDir('nx-audit-'), 'audit.jsonl');
    const svc = copyFixture('secret-seed-service', { dirName: 'secret-seed-service' });
    const run = await runCli((ctx: CliContext) => { registerMemory(ctx, memDeps()); }, ['--audit-log', audit, 'learn', evidenceWithOutcomes(), '--memory', d, '--fleet', fleetDir, '--service-dir', svc, '--actor', STEWARD, '--now', NOW]);
    expect(run.exitCode, run.stdout + run.stderr).toBe(0);
    const s = await runCli((ctx: CliContext) => { registerMemory(ctx, memDeps()); }, ['--audit-log', audit, 'memory', 'suggest', svc, '--memory', d, '--from', '18', '--now', NOW, '--scan']);
    expect(s.exitCode).toBe(0);
    expect(seedsIn({ a: read(path.dirname(audit), 'audit.jsonl'), o: run.stdout + s.stdout, e: run.stderr + s.stderr })).toEqual([]);
    expect([FAKE_ENV_VALUE_DO_NOT_READ, FAKE_TOKEN_DO_NOT_READ].some((x) => (run.stdout + s.stdout).includes(x))).toBe(false);
  });
});

// C-01..C-10 for the read-only advice command and the verify command
const SOURCES = ['src/memory', 'src/commands/memory.ts', 'src/cli/register-memory.ts'];
describeCrossCutting({
  name: 'nexus similar',
  command: ['similar'],
  register: (ctx: CliContext) => { registerMemory(ctx, memDeps()); },
  args: (dir) => [dir, '--memory', sharedMemory(), '--from', '18', '--now', NOW],
  sourceFiles: SOURCES,
  okExits: [0],
  skip: { 'C-04': 'similar has no --out: it writes nothing (F5-A26 tests the snapshot)' },
});
describeCrossCutting({
  name: 'nexus memory suggest',
  command: ['memory', 'suggest'],
  register: (ctx: CliContext) => { registerMemory(ctx, memDeps()); },
  args: (dir) => [dir, '--memory', sharedMemory(), '--from', '18', '--now', NOW],
  sourceFiles: SOURCES,
  okExits: [0],
  skip: { 'C-04': 'suggest has no --out: it writes nothing (F5-A26 tests the snapshot)' },
});

let shared: string | undefined;
function sharedMemory(): string { return (shared ??= memCopy()); }
void mkdirSync;
