import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import { verifyChain } from '../src/core/hashchain.js';
import { FLEET_JSON_SHA256, LEDGER_HEADS, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E } from './phase3-helpers.js';
import {
  DOMAIN, Driver, ENG1, ENG2, NOW, OPS, QA, RELEASE, SECURITY, SVC_OWNER, evidenceCopy, fixedDeps, fleet, ledgerLines, ledgerText, makeFleet, notReadyBaseline,
} from './fleet-helpers.js';

const SCENARIOS_HASH = '5959ae77354fa6e1d91af83a837c1cd840952b7921d9ee021eff10f9f46683d3';

const driver = (n: number, svc: string, edit?: (j: Record<string, any>) => void, dirName?: string): Driver =>
  new Driver(makeFleet(n, { edit, dirName }), svc);

const chainOk = (dir: string): number => { const v = verifyChain(ledgerText(dir)); expect(v.ok, JSON.stringify(v.problems)).toBe(true); return v.entries; };

describe('F4-A14..A16 init', () => {
  it('F4-A14 init on an empty folder writes one fleet.init entry with the fleet.json hash (the sample genesis is reproduced exactly)', async () => {
    const dir = makeFleet(0);
    const r = await fleet(['init', '--fleet', dir, '--actor', 'synthetic.admin', '--now', '2026-10-01T09:00:00Z']);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ kind: 'nexus-fleet-write', event: 'fleet.init', seq: 1, identityVerified: false, hash: LEDGER_HEADS[1] });
    const lines = ledgerLines(dir);
    expect(lines.length).toBe(1);
    expect(lines[0]!.data).toMatchObject({ fleetId: 'synthetic-fleet', fleetJsonSha256: FLEET_JSON_SHA256, serviceCount: 6 });
    expect(ledgerText(dir)).toBe(readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'phase3', 'fleet', 'ledger.sample.jsonl'), 'utf8').split('\n')[0] + '\n');
    const again = await fleet(['init', '--fleet', dir, '--actor', 'synthetic.admin', '--now', NOW]);
    expect(again.code).toBe(2);
    expect(again.json.code).toBe('ALREADY_INITIALISED');
    expect(ledgerLines(dir).length).toBe(1);
  });

  it('F4-A15 init where a service directory contains the fleet folder: FLEET_INSIDE_SERVICE, nothing written', async () => {
    const dir = makeFleet(0, { edit: (j) => { j.services[0].path = '.'; } });
    const r = await fleet(['init', '--fleet', dir, '--actor', ENG1, '--now', NOW]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('FLEET_INSIDE_SERVICE');
    expect(ledgerText(dir)).toBe('');
    const dir2 = makeFleet(0, { edit: (j) => { j.services[0].path = '..'; } });
    expect((await fleet(['init', '--fleet', dir2, '--actor', ENG1, '--now', NOW])).json.code).toBe('FLEET_INSIDE_SERVICE');
  });

  it('init on an invalid fleet.json refuses with the problems', async () => {
    const dir = makeFleet(0, { edit: (j) => { j.services[1].risk = 9; } });
    const r = await fleet(['init', '--fleet', dir, '--actor', ENG1, '--now', NOW]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('FLEET_INVALID');
    expect(ledgerText(dir)).toBe('');
  });
});

describe('F4-A21..A30 start', () => {
  it('F4-A21 start shared-lib-core at L1: appended, followedProposal true, state discovery', async () => {
    const d = driver(1, 'shared-lib-core');
    const r = await d.start('T1');
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ event: 'service.start', service: 'shared-lib-core', seq: 2, state: 'discovery', warnings: [], identityVerified: false });
    const e = ledgerLines(d.dir)[1]!;
    expect(e.data).toMatchObject({ ticket: 'T1', fromMajor: 16, toMajor: 24, toState: 'discovery', followedProposal: true });
    expect(e.actor).toBe(ENG1);
    expect(e.ts).toBe('2026-11-28T09:00:00.000Z');
    expect(chainOk(d.dir)).toBe(2);
  });

  it('F4-A22 start cards-api at L1: exit 0 with the warning NOT_PROPOSED naming the proposal', async () => {
    const d = driver(1, 'cards-api');
    const r = await d.start('T2');
    expect(r.code).toBe(0);
    expect(r.json.warnings).toEqual([{ code: 'NOT_PROPOSED', detail: 'proposed: shared-lib-core' }]);
    expect(ledgerLines(d.dir)[1]!.data.followedProposal).toBe(false);
  });

  it('F4-A23 start accounts-api at L1: DEPENDENCY_NOT_CERTIFIED naming shared-lib-core, ledger unchanged', async () => {
    const d = driver(1, 'accounts-api');
    const before = ledgerText(d.dir);
    const r = await d.start();
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ refused: true, code: 'DEPENDENCY_NOT_CERTIFIED', dependencies: ['shared-lib-core'] });
    expect(r.run.stderr).toMatch(/^nexus: DEPENDENCY_NOT_CERTIFIED/);
    expect(ledgerText(d.dir)).toBe(before);
  });

  it('F4-A24 start accounts-api at L19: MAX_IN_PROGRESS naming cards-api, ledger unchanged', async () => {
    const d = driver(19, 'accounts-api');
    const before = ledgerText(d.dir);
    const r = await d.start();
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ code: 'MAX_IN_PROGRESS', service: 'cards-api', maxInProgress: 1 });
    expect(ledgerText(d.dir)).toBe(before);
  });

  it('F4-A25 --allow-parallel while the policy forbids it: PARALLEL_NOT_ALLOWED', async () => {
    const d = driver(19, 'accounts-api');
    const r = await d.run(['start', 'accounts-api', '--ticket', 'T3', '--allow-parallel', '--reason-code', 'XRAY', '--approver', SVC_OWNER, '--approval-ref', 'R']);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('PARALLEL_NOT_ALLOWED');
    expect(ledgerLines(d.dir).length).toBe(19);
  });

  const parallel = (j: Record<string, any>): void => { j.policy.allowParallel = true; j.policy.maxInProgress = 2; };

  it('F4-A26 allowParallel with maxInProgress 2 at L19: start without the flag is PARALLEL_FLAG_REQUIRED', async () => {
    const d = driver(19, 'accounts-api', parallel);
    const r = await d.start();
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('PARALLEL_FLAG_REQUIRED');
    expect(ledgerLines(d.dir).length).toBe(19);
  });

  it('F4-A27 with the flag and a service-owner approver: exit 0 and the entry records parallel, reasonCode, approver, approvalRef', async () => {
    const d = driver(19, 'accounts-api', parallel);
    const r = await d.run(['start', 'accounts-api', '--ticket', 'T3', '--allow-parallel', '--reason-code', 'XRAY', '--approver', SVC_OWNER, '--approval-ref', 'R-1']);
    expect(r.code).toBe(0);
    expect(ledgerLines(d.dir)[19]!.data).toMatchObject({ parallel: true, reasonCode: 'XRAY', approver: SVC_OWNER, approvalRef: 'R-1' });
    expect(chainOk(d.dir)).toBe(20);
    // a third in parallel exceeds maxInProgress 2
    const d2 = new Driver(d.dir, 'payments-api');
    const third = await d2.run(['start', 'payments-api', '--ticket', 'T4', '--allow-parallel', '--reason-code', 'XRAY', '--approver', SVC_OWNER, '--approval-ref', 'R-2']);
    expect(third.json.code).toBe('MAX_IN_PROGRESS');
  });

  it('F4-A28 the parallel approver must be a service-owner: APPROVER_ROLE; and not the actor: SEPARATION_OF_DUTIES', async () => {
    const d = driver(19, 'accounts-api', parallel);
    const r = await d.run(['start', 'accounts-api', '--ticket', 'T3', '--allow-parallel', '--reason-code', 'XRAY', '--approver', QA, '--approval-ref', 'R-1']);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('APPROVER_ROLE');
    const d2 = driver(19, 'accounts-api', (j) => { parallel(j); j.roles['service-owner'].push(ENG1); });
    const s = await d2.run(['start', 'accounts-api', '--ticket', 'T3', '--allow-parallel', '--reason-code', 'XRAY', '--approver', ENG1, '--approval-ref', 'R-1']);
    expect(s.json.code).toBe('SEPARATION_OF_DUTIES');
    const missing = await d.run(['start', 'accounts-api', '--ticket', 'T3', '--allow-parallel', '--reason-code', 'XRAY']);
    expect(missing.json.code).toBe('PARALLEL_FLAG_REQUIRED');
    expect(ledgerLines(d.dir).length).toBe(19);
  });

  it('F4-A29 unknown service, already started, already certified', async () => {
    expect((await driver(19, 'unknown-svc').start()).json.code).toBe('UNKNOWN_SERVICE');
    expect((await driver(19, 'cards-api').start()).json.code).toBe('ALREADY_STARTED');
    expect((await driver(16, 'shared-lib-core').start()).json.code).toBe('ALREADY_CERTIFIED');
  });

  it('F4-A30 an actor who is not in roles.engineer: ACTOR_ROLE', async () => {
    const d = driver(1, 'shared-lib-core');
    const r = await d.run(['start', 'shared-lib-core', '--ticket', 'T1'], 'nobody.here');
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('ACTOR_ROLE');
    expect(ledgerLines(d.dir).length).toBe(1);
  });

  it('labels: a bad ticket, actor or time is LABEL_REJECTED and never echoed', async () => {
    const d = driver(1, 'shared-lib-core');
    for (const args of [['start', 'shared-lib-core', '--ticket', 'has space'], ['start', 'shared-lib-core', '--ticket', 'x'.repeat(65)]]) {
      const r = await fleet([...args, '--fleet', d.dir, '--actor', ENG1, '--now', NOW]);
      expect(r.json.code).toBe('LABEL_REJECTED');
      expect(r.run.stdout + r.run.stderr).not.toContain('has space');
    }
    expect((await fleet(['start', 'shared-lib-core', '--ticket', 'T', '--fleet', d.dir, '--actor', 'bad actor!', '--now', NOW])).json.code).toBe('LABEL_REJECTED');
    expect((await fleet(['start', 'shared-lib-core', '--ticket', 'T', '--fleet', d.dir, '--actor', ENG1, '--now', 'yesterday'])).json.code).toBe('LABEL_REJECTED');
    expect((await fleet(['start', 'shared-lib-core', '--fleet', d.dir, '--actor', ENG1, '--now', NOW])).json.code).toBe('LABEL_REJECTED');
    expect(ledgerLines(d.dir).length).toBe(1);
  });

  it('the actor defaults to NEXUS_ACTOR', async () => {
    const d = driver(1, 'shared-lib-core');
    const saved = process.env.NEXUS_ACTOR;
    process.env.NEXUS_ACTOR = ENG2;
    try {
      const r = await fleet(['start', 'shared-lib-core', '--ticket', 'T', '--fleet', d.dir, '--now', NOW], d.deps);
      expect(r.code).toBe(0);
      expect(ledgerLines(d.dir)[1]!.actor).toBe(ENG2);
    } finally { if (saved === undefined) delete process.env.NEXUS_ACTOR; else process.env.NEXUS_ACTOR = saved; }
  });
});

describe('F4-A31..A33 approve', () => {
  it('F4-A31 approve cards-api service-owner/plan: approval.record appended, identityVerified false', async () => {
    const d = driver(19, 'cards-api');
    const r = await d.approve('service-owner', 'plan', SVC_OWNER);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ event: 'approval.record', seq: 20, identityVerified: false });
    expect(ledgerLines(d.dir)[19]!.data).toMatchObject({ gate: 'G2', role: 'service-owner', scope: 'plan', approver: SVC_OWNER, decision: 'approved', bindsTo: { kind: 'label-sha256' } });
    chainOk(d.dir);
  });

  it('F4-A32 an approver outside the role: APPROVER_ROLE; the approver equal to the actor: SEPARATION_OF_DUTIES', async () => {
    const d = driver(19, 'cards-api');
    const a = await d.approve('qa', 'test-green', ENG1);
    expect(a.json.code).toBe('APPROVER_ROLE');
    const d2 = driver(19, 'cards-api', (j) => { j.roles['service-owner'].push(ENG1); });
    const b = await d2.approve('service-owner', 'plan', ENG1);
    expect(b.json.code).toBe('SEPARATION_OF_DUTIES');
    expect(ledgerLines(d.dir).length).toBe(19);
    expect(ledgerLines(d2.dir).length).toBe(19);
  });

  it('approve on a service that is not started or already certified, with an unknown role/scope, or a rejection without a reason', async () => {
    expect((await driver(19, 'accounts-api').approve('service-owner', 'plan', SVC_OWNER)).json.code).toBe('ILLEGAL_TRANSITION');
    expect((await driver(16, 'shared-lib-core').approve('service-owner', 'plan', SVC_OWNER)).json.code).toBe('ALREADY_CERTIFIED');
    expect((await driver(19, 'cards-api').approve('service-owner', 'moonshot', SVC_OWNER)).json.code).toBe('LABEL_REJECTED');
    expect((await driver(19, 'cards-api').approve('service-owner', 'plan', SVC_OWNER, ['--decision', 'rejected'])).json.code).toBe('LABEL_REJECTED');
    const d = driver(19, 'cards-api');
    const rej = await d.approve('service-owner', 'plan', SVC_OWNER, ['--decision', 'rejected', '--reason-code', 'PLAN_UNCLEAR']);
    expect(rej.code).toBe(0);
    const adv = await d.advance('changes');
    expect(adv.json.code).toBe('GATE_NOT_MET');
    expect(adv.json.missing).toEqual([{ code: 'APPROVAL_REJECTED', detail: 'service-owner/plan' }]);
  });

  it('F4-A33 a scenarios approval needs --evidence and binds the canonical scenarios hash', async () => {
    const d = driver(19, 'cards-api');
    const none = await d.approve('domain-owner', 'scenarios', DOMAIN);
    expect(none.code).toBe(2);
    expect(none.json.code).toBe('EVIDENCE_REQUIRED');
    const r = await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', d.ev]);
    expect(r.code).toBe(0);
    expect(ledgerLines(d.dir)[19]!.data.bindsTo).toEqual({ kind: 'scenarios-sha256', sha256: SCENARIOS_HASH });
  });

  it('a compare approval binds the compare file hash and needs --compare-file', async () => {
    const d = driver(19, 'cards-api');
    expect((await d.approve('domain-owner', 'compare', DOMAIN)).json.code).toBe('EVIDENCE_REQUIRED');
    const c = d.cmp();
    expect((await d.approve('domain-owner', 'compare', DOMAIN, ['--compare-file', c])).code).toBe(0);
    expect(ledgerLines(d.dir)[19]!.data.bindsTo.kind).toBe('compare-sha256');
    const bad = path.join(d.cmpDir, 'bad.json');
    writeFileSync(bad, '{"kind":"other"}');
    expect((await d.approve('domain-owner', 'compare', DOMAIN, ['--compare-file', bad])).json.code).toBe('EVIDENCE_REQUIRED');
  });

  it('evidence inside the service folder is refused (EVIDENCE_INSIDE_PROJECT)', async () => {
    const d = driver(19, 'cards-api');
    const svcDir = path.resolve(d.dir, '../projects/cards-api');
    const inside = path.join(svcDir, 'evidence');
    mkdirSync(inside, { recursive: true });
    const r = await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', inside]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('EVIDENCE_INSIDE_PROJECT');
  });
});

describe('F4-A34..A41 advance and gates', () => {
  it('F4-A34 advance cards-api --to changes at L19: GATE_NOT_MET listing service-owner/plan; gate exits 1 with the same list', async () => {
    const d = driver(19, 'cards-api');
    const r = await d.advance('changes');
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ code: 'GATE_NOT_MET', gate: 'G2', from: 'baseline-ready', to: 'changes' });
    expect(r.json.missing).toEqual([{ code: 'APPROVAL_MISSING', detail: 'service-owner/plan' }]);
    expect(ledgerLines(d.dir).length).toBe(19);
    const g = await fleet(['gate', 'cards-api', '--to', 'changes', '--fleet', d.dir]);
    expect(g.code).toBe(1);
    expect(g.json).toMatchObject({ kind: 'nexus-fleet-gate', met: false, gate: 'G2' });
    expect(g.json.missing).toEqual(r.json.missing);
    expect(ledgerLines(d.dir).length).toBe(19);
  });

  it('after a valid plan approval the advance to changes works and gate exits 0', async () => {
    const d = driver(19, 'cards-api');
    expect((await d.approve('service-owner', 'plan', SVC_OWNER)).code).toBe(0);
    const g = await fleet(['gate', 'cards-api', '--to', 'changes', '--fleet', d.dir]);
    expect(g.code).toBe(0);
    expect(g.json.met).toBe(true);
    const r = await d.advance('changes');
    expect(r.code).toBe(0);
    expect(r.json.state).toBe('changes');
    expect(ledgerLines(d.dir)[20]!.data).toMatchObject({ fromState: 'baseline-ready', toState: 'changes', gate: 'G2' });
  });

  it('F4-A35 advance --to validating from baseline-ready: ILLEGAL_TRANSITION; certified and blocked targets are routed to their commands', async () => {
    const d = driver(19, 'cards-api');
    const r = await d.advance('validating');
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('ILLEGAL_TRANSITION');
    expect(r.json.message).toMatch(/baseline-ready -> validating/);
    expect((await d.advance('certified')).json.code).toBe('ILLEGAL_TRANSITION');
    expect((await d.advance('blocked')).json.code).toBe('ILLEGAL_TRANSITION');
    expect((await d.advance('nope')).json.code).toBe('LABEL_REJECTED');
    expect((await d.run(['advance', 'cards-api'])).json.code).toBe('LABEL_REJECTED');
    expect(ledgerLines(d.dir).length).toBe(19);
  });

  it('F4-A36 advance to baseline-ready with READY evidence and the G1 approval: exit 0, baselineVerdict READY', async () => {
    const d = driver(1, 'shared-lib-core');
    await d.toBaselineReady();
    const last = ledgerLines(d.dir).at(-1)!;
    expect(last.event).toBe('service.advance');
    expect(last.data).toMatchObject({ fromState: 'discovery', toState: 'baseline-ready', gate: 'G1', baselineVerdict: 'READY' });
    chainOk(d.dir);
  });

  it('G1 without --evidence: EVIDENCE_REQUIRED', async () => {
    const d = driver(1, 'shared-lib-core');
    await d.start();
    const r = await d.advance('baseline-ready');
    expect(r.json.code).toBe('EVIDENCE_REQUIRED');
  });

  it('F4-A37 advance to baseline-ready with a NOT_READY baseline: GATE_NOT_MET with the unmet BL codes, nothing written', async () => {
    const d = new Driver(makeFleet(1), 'shared-lib-core', fixedDeps({ baseline: notReadyBaseline() }));
    d.ok(await d.start(), 'start');
    d.ok(await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', d.ev]), 'approve');
    const before = ledgerText(d.dir);
    const r = await d.advance('baseline-ready', ['--evidence', d.ev]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('GATE_NOT_MET');
    expect(r.json.missing.map((m: { code: string }) => m.code)).toEqual(expect.arrayContaining(['BASELINE_NOT_READY', 'INTERVIEW_INCOMPLETE', 'SCENARIOS_NOT_SIGNED']));
    expect(ledgerText(d.dir)).toBe(before);
  });

  it('the baseline port fails closed: unavailable (the default when wb2 is not integrated) refuses', async () => {
    const d = new Driver(makeFleet(1), 'shared-lib-core', fixedDeps({ baseline: async () => ({ available: false, reason: 'baseline check unavailable' }) }));
    d.ok(await d.start(), 'start');
    d.ok(await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', d.ev]), 'approve');
    const r = await d.advance('baseline-ready', ['--evidence', d.ev]);
    expect(r.code).toBe(2);
    expect(r.json.missing.map((m: { code: string }) => m.code)).toContain('BASELINE_CHECK_UNAVAILABLE');
    const thrown = new Driver(d.dir, 'shared-lib-core', fixedDeps({ baseline: async () => { throw new Error('boom'); } }));
    const t = await thrown.advance('baseline-ready', ['--evidence', d.ev]);
    expect(t.code).toBe(2);
    expect(t.json.missing.map((m: { code: string }) => m.code)).toContain('BASELINE_CHECK_UNAVAILABLE');
  });

  it('F4-A38 a G1 approval bound to an old scenarios hash: GATE_NOT_MET APPROVAL_STALE', async () => {
    const d = driver(1, 'shared-lib-core');
    d.ok(await d.start(), 'start');
    d.ok(await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', d.ev]), 'approve');
    const file = path.join(d.ev, 'baseline', 'scenarios.json');
    const j = JSON.parse(readFileSync(file, 'utf8'));
    j.scenarios[0].title = 'edited after the sign-off';
    writeFileSync(file, JSON.stringify(j));
    const r = await d.advance('baseline-ready', ['--evidence', d.ev]);
    expect(r.code).toBe(2);
    expect(r.json.missing.map((m: { code: string }) => m.code)).toContain('APPROVAL_STALE');
    // a re-approval of the edited file makes it pass
    d.ok(await d.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', d.ev]), 'approve again');
    d.ok(await d.advance('baseline-ready', ['--evidence', d.ev]), 'advance');
  });

  it('F4-A39 G6: both test flags, a CLEAN compare file and the three approvals: exit 0', async () => {
    const d = driver(16, 'cards-api');
    await d.toApproved();
    const last = ledgerLines(d.dir).at(-1)!;
    expect(last.data).toMatchObject({ fromState: 'validating', toState: 'approved', gate: 'G6', testsGreenOld: true, testsGreenNew: true, compareVerdict: 'CLEAN' });
    chainOk(d.dir);
  });

  it('G6 without the test flags and without a compare file lists each missing requirement', async () => {
    const d = driver(16, 'cards-api');
    await d.toValidating();
    const r = await d.advance('approved');
    expect(r.code).toBe(2);
    expect(r.json.gate).toBe('G6');
    const codes = r.json.missing.map((m: { code: string }) => m.code);
    expect(codes).toEqual(expect.arrayContaining(['TESTS_NOT_GREEN', 'COMPARE_REQUIRED', 'APPROVAL_MISSING']));
  });

  it('F4-A40 G6 with FINDINGS and no --accept-differences, and with it but complete false: GATE_NOT_MET both times; complete FINDINGS accepted is ACCEPTED', async () => {
    const d = driver(16, 'cards-api');
    await d.toValidating();
    const findings = d.cmp({ verdict: 'FINDINGS', complete: true }, 'f1');
    await d.g6Approvals(findings);
    const flags = ['--tests-green-old', '--tests-green-new', '--compare-file', findings];
    const a = await d.advance('approved', flags);
    expect(a.code).toBe(2);
    expect(a.json.missing.map((m: { code: string }) => m.code)).toEqual(['COMPARE_NOT_CLEAN']);
    const incomplete = d.cmp({ verdict: 'FINDINGS', complete: false }, 'f2');
    await d.approve('domain-owner', 'compare', DOMAIN, ['--compare-file', incomplete]);
    const b = await d.advance('approved', ['--tests-green-old', '--tests-green-new', '--accept-differences', '--compare-file', incomplete]);
    expect(b.code).toBe(2);
    expect(b.json.missing.map((m: { code: string }) => m.code)).toEqual(['COMPARE_INCOMPLETE']);
    await d.approve('domain-owner', 'compare', DOMAIN, ['--compare-file', findings]);
    const c = await d.advance('approved', [...flags, '--accept-differences']);
    expect(c.code).toBe(0);
    expect(ledgerLines(d.dir).at(-1)!.data.compareVerdict).toBe('ACCEPTED');
  });

  it('a compare approval bound to another compare file is APPROVAL_STALE', async () => {
    const d = driver(16, 'cards-api');
    await d.toValidating();
    const one = d.cmp({}, 'one');
    const two = d.cmp({ summary: { same: 1 } }, 'two');
    await d.g6Approvals(one);
    const r = await d.advance('approved', ['--tests-green-old', '--tests-green-new', '--compare-file', two]);
    expect(r.code).toBe(2);
    expect(r.json.missing.map((m: { code: string }) => m.code)).toContain('APPROVAL_STALE');
  });

  it('F4-A41 rework: approved -> changes needs a reason code; the next approval needs new G6 approvals; DOD-05 uses only valid ones', async () => {
    const d = driver(16, 'cards-api');
    const c = await d.toApproved();
    const noReason = await d.advance('changes');
    expect(noReason.code).toBe(2);
    expect(noReason.json.code).toBe('GATE_NOT_MET');
    expect(noReason.json.gate).toBe('rework');
    const re = await d.advance('changes', ['--reason-code', 'REWORK_FINDING']);
    expect(re.code).toBe(0);
    expect(ledgerLines(d.dir).at(-1)!.data).toMatchObject({ fromState: 'approved', toState: 'changes', gate: 'rework', reasonCode: 'REWORK_FINDING' });
    d.ok(await d.advance('validating'), 'validating again');
    const again = await d.advance('approved', ['--tests-green-old', '--tests-green-new', '--compare-file', c]);
    expect(again.code).toBe(2);
    expect(again.json.missing.map((m: { code: string }) => m.code)).toEqual(['APPROVAL_VOID', 'APPROVAL_VOID', 'APPROVAL_VOID']);
    await d.g6Approvals(c);
    d.ok(await d.advance('approved', ['--tests-green-old', '--tests-green-new', '--compare-file', c]), 'approved again');
    d.ok(await d.approve('release-manager', 'rollback', RELEASE), 'rollback');
    d.ok(await d.approve('operations', 'rollout', OPS), 'rollout');
    d.ok(await d.advance('rolled-out', ['--rollback-rehearsed']), 'rolled-out');
  });

  it('G7 needs the rehearsal flag and both approvals; GATE_NOT_MET lists them', async () => {
    const d = driver(16, 'cards-api');
    await d.toApproved();
    const r = await d.advance('rolled-out');
    expect(r.json.gate).toBe('G7');
    expect(r.json.missing.map((m: { code: string }) => m.code)).toEqual(['ROLLBACK_NOT_REHEARSED', 'APPROVAL_MISSING', 'APPROVAL_MISSING']);
    expect(ledgerLines(d.dir).at(-1)!.event).toBe('service.advance');
  });

  it('gate --to certified previews the finish checks', async () => {
    const d = driver(16, 'cards-api');
    await d.toRolledOut();
    const g = await fleet(['gate', 'cards-api', '--to', 'certified', '--evidence', d.ev, '--fleet', d.dir], d.deps);
    expect(g.code).toBe(1);
    expect(g.json.gate).toBe('GC');
    expect(g.json.missing.map((m: { detail: string }) => m.detail).join(' ')).toContain('service-owner/certification');
  });
});

describe('F4-A42..A45 finish', () => {
  it('F4-A42 finish cards-api at L19: STATE_NOT_ROLLED_OUT and the items that would be unmet', async () => {
    const d = driver(19, 'cards-api');
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev]);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ code: 'STATE_NOT_ROLLED_OUT', state: 'baseline-ready' });
    expect(r.json.wouldBeUnmet.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining(['DOD-02', 'DOD-03', 'DOD-04', 'DOD-05', 'DOD-06']));
    expect(ledgerLines(d.dir).length).toBe(19);
    expect((await driver(16, 'shared-lib-core').run(['finish', 'shared-lib-core', '--evidence', d.ev])).json.code).toBe('STATE_NOT_ROLLED_OUT');
  });

  it('F4-A43 finish without --evidence: EVIDENCE_REQUIRED; with an unmet DOD item: DOD_NOT_MET listing the ids', async () => {
    const d = driver(16, 'cards-api');
    await d.readyToFinish();
    const none = await d.run(['finish', 'cards-api', '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED']);
    expect(none.code).toBe(2);
    expect(none.json.code).toBe('EVIDENCE_REQUIRED');
    const before = ledgerText(d.dir);
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('DOD_NOT_MET');
    expect(r.json.unmet.map((u: { id: string }) => u.id)).toEqual(['DOD-09', 'DOD-10']);
    expect(ledgerText(d.dir)).toBe(before);
    const noOutcomes = evidenceCopy(true);
    writeFileSync(path.join(noOutcomes, 'outcomes.json'), '{}');
    const o = await d.run(['finish', 'cards-api', '--evidence', noOutcomes, '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED']);
    expect(o.json.code).toBe('DOD_NOT_MET');
    expect(o.json.unmet.map((u: { id: string }) => u.id)).toEqual(['DOD-08']);
  });

  it('finish without the certification approval: GATE_NOT_MET GC', async () => {
    const d = driver(16, 'cards-api');
    await d.toRolledOut();
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev, '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED']);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ code: 'GATE_NOT_MET', gate: 'GC' });
  });

  it('finish with approved dependencies and certs: all ten items met', async () => {
    const d = driver(16, 'cards-api');
    await d.readyToFinish();
    d.ok(await d.approve('security', 'dependencies', SECURITY), 'deps');
    d.ok(await d.approve('security', 'certs', SECURITY), 'certs');
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev]);
    expect(r.code, r.run.stdout).toBe(0);
    expect(r.json).toMatchObject({ event: 'service.finish', state: 'certified' });
    const e = ledgerLines(d.dir).at(-1)!;
    expect(Object.values(e.data.dod)).toEqual(Array(10).fill('met'));
    expect(e.data.naReasons).toBeUndefined();
    chainOk(d.dir);
    const s = await fleet(['status', '--fleet', d.dir]);
    expect(s.json.counts.certified).toBe(2);
    expect((await d.start()).json.code).toBe('ALREADY_CERTIFIED');
  });

  it('F4-A44 finish with DOD-09 and DOD-10 na and a reason code: the entry has "na" and naReasons', async () => {
    const d = driver(16, 'cards-api');
    await d.readyToFinish();
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev, '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NO_CHANGES']);
    expect(r.code, r.run.stdout).toBe(0);
    const e = ledgerLines(d.dir).at(-1)!;
    expect(e.data.dod['DOD-09']).toBe('na');
    expect(e.data.dod['DOD-10']).toBe('na');
    expect(e.data.dod['DOD-01']).toBe('met');
    expect(e.data.naReasons).toEqual({ 'DOD-09': 'NO_CHANGES', 'DOD-10': 'NO_CHANGES' });
  });

  it('F4-A45 --na DOD-01 (or --na without a reason code) is LABEL_REJECTED', async () => {
    const d = driver(16, 'cards-api');
    await d.readyToFinish();
    const r = await d.run(['finish', 'cards-api', '--evidence', d.ev, '--na', 'DOD-01', '--reason-code', 'WHY_NOT']);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('LABEL_REJECTED');
    expect((await d.run(['finish', 'cards-api', '--evidence', d.ev, '--na', 'DOD-09'])).json.code).toBe('LABEL_REJECTED');
    expect((await d.run(['finish', 'cards-api', '--evidence', d.ev, '--na', 'DOD-99', '--reason-code', 'WHY_NOT'])).json.code).toBe('LABEL_REJECTED');
  });

  it('the incomplete evidence folder fails DOD-07 and DOD-08 with the baseline NOT_READY', async () => {
    const d = new Driver(makeFleet(16), 'cards-api');
    await d.readyToFinish();
    const bad = new Driver(d.dir, 'cards-api', fixedDeps({ baseline: notReadyBaseline() }));
    const r = await bad.run(['finish', 'cards-api', '--evidence', evidenceCopy(false), '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED']);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('DOD_NOT_MET');
    expect(r.json.unmet.map((u: { id: string }) => u.id)).toEqual(['DOD-07', 'DOD-08']);
  });
});

describe('F4-A46..A49 block, unblock, clock, lock, secrets', () => {
  it('F4-A46 block then unblock: a non-service-owner is APPROVER_ROLE; the service-owner returns the service to its state', async () => {
    const d = driver(19, 'cards-api');
    const b = await d.run(['block', 'cards-api', '--reason-code', 'SYN_TEST']);
    expect(b.code).toBe(0);
    expect(b.json.state).toBe('blocked');
    expect(ledgerLines(d.dir).at(-1)!.data).toMatchObject({ fromState: 'baseline-ready', toState: 'blocked', reasonCode: 'SYN_TEST' });
    expect((await d.run(['block', 'cards-api', '--reason-code', 'SYN_TEST'])).json.code).toBe('ILLEGAL_TRANSITION');
    expect((await d.advance('changes')).json.code).toBe('ILLEGAL_TRANSITION');
    const s = await fleet(['status', '--fleet', d.dir]);
    expect(s.json.counts.blocked).toBe(1);
    expect(s.json.inProgress).toEqual(['cards-api']); // blockedFreesSlot is false: a blocked service keeps the slot
    expect((await d.run(['unblock', 'cards-api', '--approver', QA, '--approval-ref', 'APR-U'])).json.code).toBe('APPROVER_ROLE');
    const u = await d.run(['unblock', 'cards-api', '--approver', SVC_OWNER, '--approval-ref', 'APR-U']);
    expect(u.code).toBe(0);
    expect(u.json.state).toBe('baseline-ready');
    expect(ledgerLines(d.dir).at(-1)!.data).toMatchObject({ fromState: 'blocked', toState: 'baseline-ready', approver: SVC_OWNER });
    expect((await d.run(['unblock', 'cards-api', '--approver', SVC_OWNER, '--approval-ref', 'APR-U'])).json.code).toBe('ILLEGAL_TRANSITION');
    chainOk(d.dir);
  });

  it('block of a service that is not started or certified is refused; block needs a reason code', async () => {
    expect((await driver(19, 'accounts-api').run(['block', 'accounts-api', '--reason-code', 'SYN_TEST'])).json.code).toBe('ILLEGAL_TRANSITION');
    expect((await driver(16, 'shared-lib-core').run(['block', 'shared-lib-core', '--reason-code', 'SYN_TEST'])).json.code).toBe('ALREADY_CERTIFIED');
    expect((await driver(19, 'cards-api').run(['block', 'cards-api'])).json.code).toBe('LABEL_REJECTED');
  });

  it('with blockedFreesSlot a blocked service gives up the slot, and unblock needs a free slot again', async () => {
    const d = driver(19, 'cards-api', (j) => { j.policy.blockedFreesSlot = true; });
    d.ok(await d.run(['block', 'cards-api', '--reason-code', 'SYN_TEST']), 'block');
    const other = new Driver(d.dir, 'accounts-api');
    other.ok(await other.start('CHG-9'), 'start another');
    const u = await d.run(['unblock', 'cards-api', '--approver', SVC_OWNER, '--approval-ref', 'APR-U']);
    expect(u.code).toBe(2);
    expect(u.json.code).toBe('MAX_IN_PROGRESS');
  });

  it('F4-A47 a --now earlier than the last entry: CLOCK_BEHIND, ledger unchanged', async () => {
    const d = driver(19, 'cards-api');
    const before = ledgerText(d.dir);
    const r = await fleet(['approve', 'cards-api', '--role', 'service-owner', '--scope', 'plan', '--approver', SVC_OWNER, '--approval-ref', 'A', '--fleet', d.dir, '--actor', ENG1, '--now', '2026-01-01T00:00:00Z']);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('CLOCK_BEHIND');
    expect(ledgerText(d.dir)).toBe(before);
  });

  it('F4-A48 a lock file present: LEDGER_LOCKED, ledger unchanged, the lock is not removed', async () => {
    const d = driver(1, 'shared-lib-core');
    const lock = path.join(d.dir, 'ledger.lock');
    writeFileSync(lock, 'pid 1\n');
    const before = ledgerText(d.dir);
    const r = await d.start();
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('LEDGER_LOCKED');
    expect(ledgerText(d.dir)).toBe(before);
    expect(readFileSync(lock, 'utf8')).toBe('pid 1\n');
  });

  it('the lock is removed after a successful write and after a refusal inside it', async () => {
    const d = driver(1, 'shared-lib-core');
    d.ok(await d.start(), 'start');
    expect(() => readFileSync(path.join(d.dir, 'ledger.lock'))).toThrow();
    const again = await d.start();
    expect(again.json.code).toBe('ALREADY_STARTED');
    expect(() => readFileSync(path.join(d.dir, 'ledger.lock'))).toThrow();
  });

  it('F4-A49 a seeded secret as the ticket: LEDGER_FORBIDDEN_CONTENT, seed absent from stdout, stderr and the ledger', async () => {
    const d = driver(1, 'shared-lib-core');
    const before = ledgerText(d.dir);
    const r = await d.run(['start', 'shared-lib-core', '--ticket', FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('LEDGER_FORBIDDEN_CONTENT');
    expect(r.run.stdout).not.toContain('FAKE_SECRET');
    expect(r.run.stderr).not.toContain('FAKE_SECRET');
    expect(ledgerText(d.dir)).toBe(before);
    expect(ledgerText(d.dir)).not.toContain('FAKE_SECRET');
  });

  it('the ledger is never written inside a service repository and the fleet folder is the only place touched', async () => {
    const d = driver(1, 'shared-lib-core');
    const svcDir = path.resolve(d.dir, '../projects/shared-lib-core');
    mkdirSync(svcDir, { recursive: true });
    writeFileSync(path.join(svcDir, 'package.json'), '{}');
    d.ok(await d.start(), 'start');
    expect(readFileSync(path.join(svcDir, 'package.json'), 'utf8')).toBe('{}');
  });

  it('F4-A51 a fleet folder with spaces and non-ASCII letters works', async () => {
    const d = driver(16, 'cards-api', undefined, 'my fleet \u00e9');
    d.ok(await d.start(), 'start');
    expect(d.dir).toContain('my fleet');
    chainOk(d.dir);
    const s = await fleet(['status', '--fleet', d.dir]);
    expect(s.code).toBe(0);
  });

  it('entry hashes are canonical: each appended line equals canonicalJson of its parsed form', async () => {
    const d = driver(16, 'cards-api');
    await d.toApproved();
    for (const line of ledgerText(d.dir).split('\n').filter((l) => l !== '')) {
      const e = JSON.parse(line) as Record<string, unknown>;
      expect(canonicalJson(e)).toBe(line);
      const { hash, ...rest } = e;
      expect(sha256Hex(canonicalJson(rest))).toBe(hash);
    }
  });
});

describe('self-recorded approval mode', () => {
  const selfRecorded = (j: Record<string, any>): void => { j.policy.approvalMode = 'self-recorded'; };

  it('the approver runs approve as themselves; an engineer approving is SEPARATION_OF_DUTIES', async () => {
    const d = driver(19, 'cards-api', selfRecorded);
    const ok = await d.run(['approve', 'cards-api', '--role', 'service-owner', '--scope', 'plan', '--approver', SVC_OWNER, '--approval-ref', 'A'], SVC_OWNER);
    expect(ok.code, ok.run.stdout).toBe(0);
    const other = await d.run(['approve', 'cards-api', '--role', 'service-owner', '--scope', 'plan', '--approver', SVC_OWNER, '--approval-ref', 'A'], ENG1);
    expect(other.json.code).toBe('ACTOR_ROLE');
    const d2 = driver(19, 'cards-api', (j) => { selfRecorded(j); j.roles['service-owner'].push(ENG2); });
    const sod = await d2.run(['approve', 'cards-api', '--role', 'service-owner', '--scope', 'plan', '--approver', ENG2, '--approval-ref', 'A'], ENG2);
    expect(sod.json.code).toBe('SEPARATION_OF_DUTIES');
  });
});

describe('fleet.json edits after init', () => {
  it('a service added after init can be started; FLEET_JSON_CHANGED stays a warning', async () => {
    const d = driver(19, 'cards-api');
    const j = JSON.parse(readFileSync(path.join(d.dir, 'fleet.json'), 'utf8'));
    j.services.push({ name: 'extra-svc', path: '../projects/extra-svc', dependsOn: [], from: 18, risk: 1, frameworks: [], packageManager: 'npm', tags: [], keyDeps: [] });
    writeFileSync(path.join(d.dir, 'fleet.json'), JSON.stringify(j));
    const v = await fleet(['verify', '--fleet', d.dir, '--anchor', LEDGER_HEADS[19]]);
    expect(v.code).toBe(0);
    expect(v.json.warnings.map((w: { code: string }) => w.code)).toContain('FLEET_JSON_CHANGED');
    expect((await fleet(['status', '--fleet', d.dir])).json.counts['not-started']).toBe(5);
  });
});
