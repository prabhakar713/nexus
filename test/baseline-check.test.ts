import { describe, it, expect } from 'vitest';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalSha256 } from '../src/core/canonical.js';
import { checkBaseline, requireBaseline } from '../src/baseline/check.js';
import { evaluateInterview } from '../src/baseline/interview.js';
import { FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, copyFixture, makeServiceCopy, seedsIn, tempDir, toCrlf, withBom } from './phase3-helpers.js';
import { COVERAGE, INTERVIEW, MANIFEST, SCEN, SIG, TR, check, expressService, incompleteEvidence, jsonOf, mutateJson, readJson, readyEvidence, remove, writeJson } from './baseline-support.js';

// T42 F2: `baseline check` BL-01..BL-08 (SPEC 2.5, acceptance F2-A01..A18, A44).

const req = (report: any, id: string): any => report.requirements.find((r: any) => r.id === id);

describe('baseline check: the fixtures', () => {
  it('F2-A01 the complete evidence is NOT_READY: BL-04 unmet (attestation only), the other seven met, note ATTESTATION_ONLY', async () => {
    const svc = expressService();
    const r = await check(svc, readyEvidence());
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(out).toMatchObject({ schema: 1, kind: 'nexus-baseline-check', service: 'synthetic-express-service', fromMajor: 18, verdict: 'NOT_READY', complete: true, unmet: ['BL-04'], rejectedRuns: [], notes: ['ATTESTATION_ONLY'], coverage: 'adequate' });
    expect(out.requirements.map((x: any) => [x.id, x.status])).toEqual(['BL-01', 'BL-02', 'BL-03', 'BL-04', 'BL-05', 'BL-06', 'BL-07', 'BL-08'].map((id) => [id, id === 'BL-04' ? 'unmet' : 'met']));
    expect(req(out, 'BL-04').code).toBe('IDENTITY_NOT_VERIFIED');
    expect(out.requirements.map((x: any) => x.name)).toEqual(['manifest-valid', 'interview-complete', 'scenarios-defined', 'scenarios-signed', 'old-node-tests', 'coverage-known', 'characterization', 'evidence-hygiene']);
    expect(req(out, 'BL-07').detail).toContain('met (not required)');
    expect(req(out, 'BL-03').detail).toContain('6 scenarios');
    expect(req(out, 'BL-05').detail).toContain('TR-001');
  });

  it('F2-A02 the incomplete evidence is NOT_READY: exit 1, unmet BL-02..BL-07 with the codes of EXPECTED', async () => {
    const r = await check(expressService(), incompleteEvidence());
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(out.verdict).toBe('NOT_READY');
    expect(out.complete).toBe(true);
    expect(out.unmet).toEqual(['BL-02', 'BL-03', 'BL-04', 'BL-05', 'BL-06', 'BL-07']);
    expect(out.requirements.map((x: any) => [x.id, x.code])).toEqual([
      ['BL-01', null], ['BL-02', 'INTERVIEW_INCOMPLETE'], ['BL-03', 'SCENARIOS_BELOW_MINIMUM'], ['BL-04', 'SCENARIOS_NOT_SIGNED'],
      ['BL-05', 'NO_VALID_OLD_NODE_TEST_RUN'], ['BL-06', 'COVERAGE_UNKNOWN'], ['BL-07', 'CHARACTERIZATION_REQUIRED'], ['BL-08', null],
    ]);
    expect(out.rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'WRONG_NODE_MAJOR' }]);
    expect(out.coverage).toBe('unknown');
    expect(out.notes).toEqual([]);
    expect(req(out, 'BL-07').detail).toContain('have 0, need 5');
    expect(req(out, 'BL-07').detail).toContain('coverage is weak or unknown: write at least 5 characterization tests that pass on the old Node before any change');
  });

  it('the sign-off hash of the sample is the one EXPECTED.md states (canonical sha256 of scenarios.json)', () => {
    const dir = readyEvidence();
    expect(canonicalSha256(readJson(SCEN(dir)))).toBe('5959ae77354fa6e1d91af83a837c1cd840952b7921d9ee021eff10f9f46683d3');
  });

  it('--format text prints the same verdict and the unmet list', async () => {
    const r = await check(expressService(), incompleteEvidence(), ['--format', 'text']);
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain('NOT_READY');
    expect(r.stdout).toContain('unmet: BL-02, BL-03, BL-04, BL-05, BL-06, BL-07');
    expect(r.stdout).toContain('rejected runs: TR-001 WRONG_NODE_MAJOR');
    const bad = await check(expressService(), readyEvidence(), ['--format', 'xml']);
    expect(bad.exitCode).toBe(2);
    expect(bad.stdout).toBe('');
  });
});

describe('baseline check: negative cases on copies of the READY evidence', () => {
  it('F2-A03 one scenario title changed after the sign-off: BL-04 SIGNOFF_STALE, exit 1', async () => {
    const ev = readyEvidence();
    mutateJson(SCEN(ev), (v) => { v.scenarios[0].title = 'Account list returns 201'; });
    const r = await check(expressService(), ev);
    expect(r.exitCode).toBe(1);
    expect(req(jsonOf(r), 'BL-04')).toMatchObject({ status: 'unmet', code: 'SIGNOFF_STALE' });
    expect(jsonOf(r).unmet).toEqual(['BL-04']);
  });

  it.each([
    ['a scenario id', (v: any) => { v.scenarios[0].id = 'SC-101'; }],
    ['the critical flag', (v: any) => { v.scenarios[1].critical = false; }],
    ['a scenario added', (v: any) => { v.scenarios.push({ id: 'SC-007', title: 'Extra', kind: 'http', critical: false, tags: [] }); }],
    ['a scenario removed', (v: any) => { v.scenarios.pop(); }],
    ['a tag', (v: any) => { v.scenarios[2].tags.push('extra'); }],
  ])('F2-A03 stale sign-off after changing %s', async (_name, change) => {
    const ev = readyEvidence();
    mutateJson(SCEN(ev), change);
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-04').code).toBe('SIGNOFF_STALE');
  });

  it('F2-A04 reformatting scenarios.json (key order, CRLF, indentation) does not make the sign-off stale', async () => {
    const ev = readyEvidence();
    const original = readJson(SCEN(ev));
    const reordered = { scenarios: original.scenarios.map((s: any) => ({ tags: s.tags, critical: s.critical, kind: s.kind, title: s.title, id: s.id })), service: original.service, kind: original.kind, schema: original.schema };
    writeFileSync(SCEN(ev), toCrlf(JSON.stringify(reordered, null, 4)));
    const r = await check(expressService(), ev);
    expect(r.exitCode).toBe(1);
    expect(req(jsonOf(r), 'BL-04').code).toBe('IDENTITY_NOT_VERIFIED');
    // and with a BOM
    writeFileSync(SCEN(ev), withBom(JSON.stringify(reordered)));
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-04').code).toBe('IDENTITY_NOT_VERIFIED');
  });

  it('F2-A05 sign-off file deleted: BL-04 SCENARIOS_NOT_SIGNED; no ATTESTATION_ONLY note', async () => {
    const ev = readyEvidence();
    remove(SIG(ev));
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-04')).toMatchObject({ status: 'unmet', code: 'SCENARIOS_NOT_SIGNED' });
    expect(out.notes).toEqual([]);
  });

  it('F2-A06 sign-off where the approver equals recordedBy: BL-04 SEPARATION_OF_DUTIES', async () => {
    const ev = readyEvidence();
    mutateJson(SIG(ev), (v) => { v.approver = v.recordedBy; });
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-04')).toMatchObject({ status: 'unmet', code: 'SEPARATION_OF_DUTIES' });
  });

  it('a sign-off that is not valid (wrong role, identityVerified true, extra key) is SIGNOFF_INVALID', async () => {
    for (const change of [(v: any) => { v.role = 'engineer'; }, (v: any) => { v.identityVerified = true; }, (v: any) => { v.extra = 1; }, (v: any) => { v.bindsTo.canonicalSha256 = 'abc'; }]) {
      const ev = readyEvidence();
      mutateJson(SIG(ev), change);
      expect(req(jsonOf(await check(expressService(), ev)), 'BL-04').code).toBe('SIGNOFF_INVALID');
    }
    const ev = readyEvidence();
    writeFileSync(SIG(ev), '{not json');
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-04').code).toBe('SIGNOFF_INVALID');
  });

  it('F2-A07 one [[REQUIRED]] left in the interview: BL-02 unmet, detail counts 1 marker', async () => {
    const ev = readyEvidence();
    const text = readFileSync(INTERVIEW(ev), 'utf8').replace('Synthetic: none recorded.', '[[REQUIRED]]');
    writeFileSync(INTERVIEW(ev), text);
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-02')).toMatchObject({ status: 'unmet', code: 'INTERVIEW_INCOMPLETE' });
    expect(req(out, 'BL-02').detail).toMatch(/^1 \[\[REQUIRED\]\] marker\(s\) remain; 1 section\(s\) empty/);
  });

  it('F2-A08 an empty section 3 body: BL-02 unmet', async () => {
    const ev = readyEvidence();
    const text = readFileSync(INTERVIEW(ev), 'utf8').replace('Synthetic: transfers are accepted once per request id; amounts are never rounded.', '');
    writeFileSync(INTERVIEW(ev), text);
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-02').status).toBe('unmet');
    expect(req(out, 'BL-02').detail).toMatch(/^0 \[\[REQUIRED\]\] marker\(s\) remain; 1 section\(s\) empty/);
  });

  it('F2-A09 a run recorded on Node 24: BL-05 unmet WRONG_NODE_MAJOR', async () => {
    const ev = readyEvidence();
    mutateJson(TR(ev), (v) => { v.node = { version: '24.1.0', major: 24, source: 'declared' }; });
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-05')).toMatchObject({ status: 'unmet', code: 'NO_VALID_OLD_NODE_TEST_RUN' });
    expect(out.rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'WRONG_NODE_MAJOR' }]);
  });

  it('F2-A10 a run with failed 2: TESTS_FAILED (also when the exit code is non-zero)', async () => {
    for (const exitCode of [0, 1]) {
      const ev = readyEvidence();
      mutateJson(TR(ev), (v) => { v.counts = { passed: 41, failed: 2, skipped: 0, total: 43 }; v.exitCode = exitCode; });
      expect(jsonOf(await check(expressService(), ev)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'TESTS_FAILED' }]);
    }
  });

  it('F2-A11 a run with total 0: NO_TESTS', async () => {
    const ev = readyEvidence();
    mutateJson(TR(ev), (v) => { v.counts = { passed: 0, failed: 0, skipped: 0, total: 0 }; });
    expect(jsonOf(await check(expressService(), ev)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'NO_TESTS' }]);
  });

  it('a run with exit code 1 but no failed test: EXIT_NONZERO; another phase: PHASE_MISMATCH', async () => {
    const ev = readyEvidence();
    mutateJson(TR(ev), (v) => { v.exitCode = 1; });
    expect(jsonOf(await check(expressService(), ev)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'EXIT_NONZERO' }]);
    const ev2 = readyEvidence();
    mutateJson(TR(ev2), (v) => { v.phase = 'after-new'; });
    expect(jsonOf(await check(expressService(), ev2)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'PHASE_MISMATCH' }]);
  });

  it('two baseline-old runs, the later one failing: BL-05 unmet (the latest wins); the later one passing makes it met again', async () => {
    const ev = readyEvidence();
    const good = readJson(TR(ev));
    writeJson(TR(ev, '002'), { ...good, runId: 'TR-002', counts: { passed: 40, failed: 3, skipped: 0, total: 43 } });
    let out = jsonOf(await check(expressService(), ev));
    expect(out.rejectedRuns).toEqual([{ runId: 'TR-002', reason: 'TESTS_FAILED' }]);
    writeJson(TR(ev, '003'), { ...good, runId: 'TR-003' });
    out = jsonOf(await check(expressService(), ev));
    expect(out.verdict).toBe('NOT_READY');
    expect(req(out, 'BL-05').status).toBe('met');
    expect(out.rejectedRuns).toEqual([]);
  });

  it('a newer record that cannot be read is never skipped in favour of an older good run (RECORD_INVALID)', async () => {
    const ev = readyEvidence();
    writeFileSync(TR(ev, '002'), '{ broken');
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-05').status).toBe('unmet');
    expect(out.rejectedRuns).toEqual([{ runId: 'TR-002', reason: 'RECORD_INVALID' }]);
    // a record whose runId differs from its file name is invalid too
    const ev2 = readyEvidence();
    mutateJson(TR(ev2), (v) => { v.runId = 'TR-009'; });
    expect(jsonOf(await check(expressService(), ev2)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'RECORD_INVALID' }]);
  });

  it('a run whose counts do not add up (total != passed+failed+skipped) is RECORD_INVALID', async () => {
    const ev = readyEvidence();
    mutateJson(TR(ev), (v) => { v.counts.total = 99; });
    expect(jsonOf(await check(expressService(), ev)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'RECORD_INVALID' }]);
  });
});

describe('baseline check: coverage and characterization (BL-06, BL-07)', () => {
  const writeCt = (ev: string, n: number, status: string): void => {
    const id = `CT-${String(n).padStart(3, '0')}`;
    writeJson(path.join(ev, 'baseline', 'characterization', `${id}.json`), { schema: 1, kind: 'nexus-characterization', id, title: `Pin ${n}`, testRef: `test/characterization/t${n}.spec.js`, status, recordedAt: '2026-11-10T10:00:00.000Z', recordedBy: 'synthetic.engineer1' });
  };
  const weakCoverage = (ev: string): void => mutateJson(COVERAGE(ev), (v) => { v.status = 'weak'; v.totals.lines = 55; });

  it('F2-A12 coverage weak (55) with 4 passing-old records: BL-07 unmet (have 4, need 5)', async () => {
    const ev = readyEvidence();
    weakCoverage(ev);
    for (let i = 1; i <= 4; i++) writeCt(ev, i, 'passing-old');
    const out = jsonOf(await check(expressService(), ev));
    expect(out.coverage).toBe('weak');
    expect(req(out, 'BL-06').status).toBe('met');
    expect(req(out, 'BL-07')).toMatchObject({ status: 'unmet', code: 'CHARACTERIZATION_REQUIRED' });
    expect(req(out, 'BL-07').detail).toContain('have 4, need 5');
  });

  it('F2-A13 coverage weak with 5 passing-old records: BL-07 met', async () => {
    const ev = readyEvidence();
    weakCoverage(ev);
    for (let i = 1; i <= 5; i++) writeCt(ev, i, 'passing-old');
    const r = await check(expressService(), ev);
    expect(r.exitCode).toBe(1);
    expect(req(jsonOf(r), 'BL-07').status).toBe('met');
    expect(req(jsonOf(r), 'BL-04').code).toBe('IDENTITY_NOT_VERIFIED');
  });

  it('F2-A14 5 records with status planned do not count', async () => {
    const ev = readyEvidence();
    weakCoverage(ev);
    for (let i = 1; i <= 5; i++) writeCt(ev, i, 'planned');
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-07').detail).toContain('have 0, need 5');
  });

  it('F2-A15 coverage adequate: BL-07 is "met (not required)" even with no characterization record', async () => {
    const out = jsonOf(await check(expressService(), readyEvidence()));
    expect(req(out, 'BL-07')).toMatchObject({ status: 'met', code: null });
    expect(req(out, 'BL-07').detail).toMatch(/^met \(not required\)/);
  });

  it('a status "adequate" that the totals contradict is recomputed from the manifest threshold (a hand edit cannot hide weak coverage)', async () => {
    const ev = readyEvidence();
    mutateJson(COVERAGE(ev), (v) => { v.totals.lines = 20; });
    const out = jsonOf(await check(expressService(), ev));
    expect(out.coverage).toBe('weak');
    expect(out.notes).toContain('COVERAGE_STATUS_RECOMPUTED');
    expect(req(out, 'BL-07').status).toBe('unmet');
  });

  it('BL-06: without coverage.json the service coverage summary is used read-only (nothing is written)', async () => {
    const ev = readyEvidence();
    remove(COVERAGE(ev));
    const svc = expressService();
    mkdirSync(path.join(svc, 'coverage'), { recursive: true });
    const lines = (pct: number): any => ({ total: { lines: { total: 100, covered: pct, skipped: 0, pct }, statements: { pct }, functions: { pct }, branches: { pct } } });
    writeJson(path.join(svc, 'coverage', 'coverage-summary.json'), lines(82.5));
    let out = jsonOf(await check(svc, ev));
    expect(out.coverage).toBe('adequate');
    expect(req(out, 'BL-06').detail).toContain('read-only');
    writeJson(path.join(svc, 'coverage', 'coverage-summary.json'), lines(40));
    out = jsonOf(await check(svc, ev));
    expect(out.coverage).toBe('weak');
    expect(req(out, 'BL-07').status).toBe('unmet');
    writeFileSync(path.join(svc, 'coverage', 'coverage-summary.json'), 'not json');
    out = jsonOf(await check(svc, ev));
    expect(out.coverage).toBe('unknown');
    expect(out.notes).toContain('COVERAGE_UNPARSABLE');
    expect(req(out, 'BL-06').code).toBe('COVERAGE_UNKNOWN');
  });
});

describe('baseline check: manifest, hygiene and location', () => {
  it('F2-A16 evidence inside the service directory: exit 2 EVIDENCE_INSIDE_PROJECT', async () => {
    const svc = expressService();
    const inside = path.join(svc, 'evidence');
    cpSync(readyEvidence(), inside, { recursive: true });
    const r = await check(svc, inside);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('EVIDENCE_INSIDE_PROJECT');
  });

  it('a service directory inside the evidence folder is refused too', async () => {
    const ev = readyEvidence();
    const svc = path.join(ev, 'service');
    cpSync(expressService(), svc, { recursive: true });
    const r = await check(svc, ev);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('EVIDENCE_INSIDE_PROJECT');
  });

  it('F2-A17 a test-run with the key env: BL-08 EVIDENCE_HYGIENE names the key, never the value', async () => {
    const ev = readyEvidence();
    mutateJson(TR(ev), (v) => { v.env = { NODE_ENV: 'ultra-secret-value-xyz' }; });
    const r = await check(expressService(), ev);
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(req(out, 'BL-08')).toMatchObject({ status: 'unmet', code: 'EVIDENCE_HYGIENE' });
    expect(req(out, 'BL-08').detail).toContain('baseline/test-results/TR-001.json');
    expect(req(out, 'BL-08').detail).toContain('forbidden key "env"');
    expect(r.stdout + r.stderr).not.toContain('ultra-secret-value-xyz');
    expect(r.stdout + r.stderr).not.toContain('NODE_ENV');
    // the record also stops being a valid test run: BL-05 sees RECORD_INVALID
    expect(out.rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'RECORD_INVALID' }]);
  });

  it.each(['headerValues', 'body', 'bodyText', 'token', 'password', 'secret', 'authorization', 'cookie', 'url', 'Authorization'])('BL-08: a nested forbidden key %s is found', async (key) => {
    const ev = readyEvidence();
    mutateJson(COVERAGE(ev), (v) => { v.totals.deep = { list: [{ [key]: 'v' }] }; });
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-08').status).toBe('unmet');
    expect(req(out, 'BL-08').detail).toContain(`forbidden key "${key}"`);
  });

  it('F2-A18 the seeded secret in interview-notes.md: BL-08 unmet naming the file and rule canary; the seed appears nowhere in the output or the audit log', async () => {
    const ev = readyEvidence();
    writeFileSync(INTERVIEW(ev), readFileSync(INTERVIEW(ev), 'utf8') + `\nNote: ${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}\n`);
    const audit = path.join(tempDir('nx-audit-'), 'audit.jsonl');
    const r = await check(expressService(), ev, ['--audit-log', audit]);
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(req(out, 'BL-08')).toMatchObject({ status: 'unmet', code: 'EVIDENCE_HYGIENE' });
    expect(req(out, 'BL-08').detail).toBe('baseline/interview-notes.md: rule canary');
    expect(seedsIn({ stdout: r.stdout, stderr: r.stderr, audit: readFileSync(audit, 'utf8') })).toEqual([]);
  });

  it('BL-08: secret patterns in an evidence text file (private key, JWT, URL credentials) are rule-named, never printed', async () => {
    for (const [text, rule] of [['-----BEGIN PRIVATE KEY-----', 'private-key'], ['eyJhbGciOiJIUzI1NiJ9abc.eyJzdWIiOiIxIn0', 'jwt'], ['https://user:pw123@host.example/x', 'url-credentials']] as const) {
      const ev = readyEvidence();
      writeFileSync(INTERVIEW(ev), readFileSync(INTERVIEW(ev), 'utf8') + `\n${text}\n`);
      const r = await check(expressService(), ev);
      expect(req(jsonOf(r), 'BL-08').detail).toBe(`baseline/interview-notes.md: rule ${rule}`);
      expect(r.stdout).not.toContain('pw123');
    }
  });

  it('BL-08: sha256 hex values are normal in evidence (standard egress mode)', async () => {
    expect(readFileSync(path.join(readyEvidence(), 'runs', 'old', 'scenario-results.json'), 'utf8')).toMatch(/[0-9a-f]{64}/);
    expect(jsonOf(await check(expressService(), readyEvidence())).verdict).toBe('NOT_READY');
  });

  it('BL-08 reads only the files it names: an unrelated file with a secret in the evidence folder is neither read nor reported', async () => {
    const ev = readyEvidence();
    writeFileSync(path.join(ev, 'notes.txt'), FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E);
    writeFileSync(path.join(ev, 'baseline', 'test-results', 'TR-notes.json'), FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E);
    const out = jsonOf(await check(expressService(), ev));
    expect(out.verdict).toBe('NOT_READY');
    expect(req(out, 'BL-08').status).toBe('met');
  });

  it('a symbolic link in place of a named file is refused (no link is followed)', async () => {
    const ev = readyEvidence();
    const real = path.join(tempDir('nx-link-'), 'coverage.json');
    writeFileSync(real, readFileSync(COVERAGE(ev)));
    remove(COVERAGE(ev));
    try { symlinkSync(real, COVERAGE(ev)); } catch { return; } // no symlink permission (Windows without developer mode)
    const out = jsonOf(await check(expressService(), ev));
    expect(req(out, 'BL-08').detail).toContain('symbolic link');
    expect(out.notes).toContain('COVERAGE_RECORD_INVALID');
  });

  it('BL-01: a service name that differs from the package name is SERVICE_MISMATCH', async () => {
    const svc = expressService();
    mutateJson(path.join(svc, 'package.json'), (v) => { v.name = 'other-service'; });
    expect(req(jsonOf(await check(svc, readyEvidence())), 'BL-01')).toMatchObject({ status: 'unmet', code: 'SERVICE_MISMATCH' });
  });

  it('BL-01: a manifest that does not pass its schema is MANIFEST_INVALID and the requirements that need it are "invalid" (complete false)', async () => {
    const ev = readyEvidence();
    mutateJson(MANIFEST(ev), (v) => { v.fromMajor = 12; });
    const r = await check(expressService(), ev);
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(req(out, 'BL-01')).toMatchObject({ status: 'unmet', code: 'MANIFEST_INVALID' });
    for (const id of ['BL-03', 'BL-05', 'BL-06', 'BL-07']) expect(req(out, id).status).toBe('invalid');
    expect(out.complete).toBe(false);
    expect(out.verdict).toBe('NOT_READY');
  });

  it.each([
    ['fromMajor 24', (v: any) => { v.fromMajor = 24; }],
    ['toMajor 22', (v: any) => { v.toMajor = 22; }],
    ['an unknown key', (v: any) => { v.extra = true; }],
    ['threshold 0', (v: any) => { v.thresholds.minScenarios = 0; }],
  ])('BL-01: manifest with %s is invalid', async (_n, change) => {
    const ev = readyEvidence();
    mutateJson(MANIFEST(ev), change);
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-01').code).toBe('MANIFEST_INVALID');
  });

  it('a missing or non-JSON baseline.json exits 2 (the manifest itself cannot be read)', async () => {
    const ev = readyEvidence();
    remove(MANIFEST(ev));
    let r = await check(expressService(), ev);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('MANIFEST_UNREADABLE');
    writeFileSync(MANIFEST(ev), 'nope');
    r = await check(expressService(), ev);
    expect(r.exitCode).toBe(2);
    const gone = await check(expressService(), path.join(tempDir('nx-gone-'), 'nothing'));
    expect(gone.exitCode).toBe(2);
    expect(gone.stderr).toContain('EVIDENCE_NOT_FOUND');
  });

  it('BL-03: no critical scenario is NO_CRITICAL_SCENARIO; duplicate ids or a forbidden field make it SCENARIOS_INVALID', async () => {
    let ev = readyEvidence();
    mutateJson(SCEN(ev), (v) => { v.scenarios.forEach((s: any) => { s.critical = false; }); });
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-03').code).toBe('NO_CRITICAL_SCENARIO');
    ev = readyEvidence();
    mutateJson(SCEN(ev), (v) => { v.scenarios[1].id = v.scenarios[0].id; });
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-03').code).toBe('SCENARIOS_INVALID');
    ev = readyEvidence();
    mutateJson(SCEN(ev), (v) => { v.scenarios[0].request = { path: '/x' }; });
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-03').code).toBe('SCENARIOS_INVALID');
    ev = readyEvidence();
    mutateJson(SCEN(ev), (v) => { v.scenarios[0].title = 'bad title \u00e9'; });
    expect(req(jsonOf(await check(expressService(), ev)), 'BL-03').code).toBe('SCENARIOS_INVALID');
  });

  it('F2-A44 CRLF evidence files and a BOM on the JSON files are accepted; paths with spaces and non-ASCII letters work', async () => {
    const odd = path.join(tempDir('nx-odd-'), 'evidence \u00e9 dir');
    cpSync(readyEvidence(), odd, { recursive: true });
    for (const f of [MANIFEST(odd), SCEN(odd), SIG(odd), COVERAGE(odd), TR(odd), INTERVIEW(odd)]) writeFileSync(f, toCrlf(readFileSync(f, 'utf8')));
    writeFileSync(MANIFEST(odd), withBom(readFileSync(MANIFEST(odd), 'utf8')));
    const svc = expressService({ dirName: 'my service \u00e9' });
    const r = await check(svc, odd);
    expect(r.exitCode).toBe(1);
    expect(jsonOf(r).verdict).toBe('NOT_READY');
    expect(req(jsonOf(r), 'BL-04').code).toBe('IDENTITY_NOT_VERIFIED');
  });
});

describe('checkBaseline and requireBaseline (the seam for run --require-baseline and the fleet worker)', () => {
  it('checkBaseline returns the same report as the command and never throws for unmet requirements', () => {
    const report = checkBaseline(expressService(), incompleteEvidence());
    expect(report.verdict).toBe('NOT_READY');
    expect(report.unmet).toEqual(['BL-02', 'BL-03', 'BL-04', 'BL-05', 'BL-06', 'BL-07']);
  });

  it('requireBaseline: typed-name evidence is not ready; BASELINE_NOT_READY with the unmet ids otherwise', () => {
    const ok = requireBaseline(expressService(), readyEvidence());
    expect(ok.ready).toBe(false);
    expect(ok.code).toBe('BASELINE_NOT_READY');
    expect(ok.message).toContain('BL-04');
    const no = requireBaseline(expressService(), incompleteEvidence());
    expect(no.ready).toBe(false);
    expect(no.code).toBe('BASELINE_NOT_READY');
    expect(no.message).toContain('BL-02');
  });

  it('it throws BaselineError (exit 2 territory) for evidence inside the project and for a missing folder', () => {
    const svc = expressService();
    const inside = path.join(svc, 'ev');
    cpSync(readyEvidence(), inside, { recursive: true });
    expect(() => checkBaseline(svc, inside)).toThrow(/outside the service directory/);
    expect(() => checkBaseline(svc, path.join(tempDir('nx-x-'), 'none'))).toThrow(/does not exist/);
  });

  it('it never writes: the evidence and the service directory are byte-identical afterwards', async () => {
    const { snapshotTree, treeChangesSince } = await import('./phase3-helpers.js');
    const svc = expressService();
    const ev = readyEvidence();
    const a = snapshotTree(svc), b = snapshotTree(ev);
    checkBaseline(svc, ev);
    expect(treeChangesSince(a, svc)).toEqual([]);
    expect(treeChangesSince(b, ev)).toEqual([]);
  });
});

describe('interview evaluation (BL-02) reports counts only', () => {
  it('ignores HTML comments (a marker inside a comment does not count) and accepts "none" as content', () => {
    const base = [
      '# Owner interview notes', '', 'Service: s', 'Interviewed role: r', 'Interviewer: i', 'Date: 2026-01-01', 'Change ticket: T-1', '',
      '<!-- [[REQUIRED]] in a comment -->', ...Array.from({ length: 8 }, (_v, i) => `## ${i + 1}. Section\nnone`),
    ].join('\n');
    expect(evaluateInterview(base)).toEqual({ complete: true, markers: 0, emptySections: 0, emptyHeaders: 0 });
  });
  it('an unterminated comment does not hide the rest of the file', () => {
    const text = '<!-- open\nService: s\n## 1. A\n[[REQUIRED]]\n';
    expect(evaluateInterview(text).markers).toBe(1);
  });
  it('a section with two characters is empty; "ok." (3) is not; a header with only a marker is empty', () => {
    const t = (body: string): string => `Service: s\nInterviewed role: r\nInterviewer: i\nDate: d\nChange ticket: t\n${Array.from({ length: 8 }, (_v, i) => `## ${i + 1}. S\n${i === 0 ? body : 'content here'}`).join('\n')}`;
    expect(evaluateInterview(t('no')).emptySections).toBe(1);
    expect(evaluateInterview(t('ok.')).emptySections).toBe(0);
    expect(evaluateInterview('Service: [[REQUIRED: say]]\n').emptyHeaders).toBe(5);
  });
});

describe('copyFixture sanity for the incomplete evidence', () => {
  it('has the layout the tests rely on', () => {
    const ev = copyFixture('evidence-sample/incomplete-evidence');
    expect(readJson(MANIFEST(ev)).service).toBe('synthetic-express-service');
    expect(makeServiceCopy('express-service')).toBeTruthy();
  });
});
