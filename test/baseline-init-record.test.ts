import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalSha256 } from '../src/core/canonical.js';
import { parseJunit } from '../src/baseline/junit.js';
import { loadInterviewTemplate } from '../src/baseline/interview.js';
import { unambiguousMajor } from '../src/baseline/io.js';
import { NEXUS_VERSION } from '../src/core/version.js';
import { FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, makeServiceCopy, seedsIn, snapshotTree, tempDir, treeChangesSince, walkFiles } from './phase3-helpers.js';
import { COVERAGE, INTERVIEW, MANIFEST, SCEN, SIG, TR, baselineCli, check, expressService, jsonOf, mutateJson, newEvidenceDir, readJson, readyEvidence, writeJson } from './baseline-support.js';

// T42 F2: `baseline init` and `baseline record` (SPEC 2.4, acceptance F2-A19..A29).

const NOW = '2026-11-28T10:00:00.000Z';
const initArgs = (svc: string, ev: string, extra: string[] = []): string[] => ['baseline', 'init', svc, '--evidence', ev, '--from', '18', '--ticket', 'CHG-SYN-0012', '--actor', 'synthetic.engineer1', '--now', NOW, ...extra];

async function initialised(opts: { scenarios?: boolean } = {}): Promise<{ svc: string; ev: string }> {
  const svc = expressService();
  const ev = newEvidenceDir();
  const r = await baselineCli(initArgs(svc, ev));
  expect(r.exitCode, r.stderr).toBe(0);
  if (opts.scenarios !== false) {
    const sc = readJson(SCEN(ev));
    sc.scenarios = [
      { id: 'SC-001', title: 'Account list returns 200', kind: 'http', critical: true, tags: ['accounts'] },
      { id: 'SC-002', title: 'Transfer is accepted with 202', kind: 'http', critical: true, tags: [] },
      { id: 'SC-003', title: 'Statement export', kind: 'http', critical: false, tags: [] },
    ];
    writeJson(SCEN(ev), sc);
  }
  return { svc, ev };
}

const recordArgs = (svc: string, ev: string, type: string, extra: string[]): string[] => ['baseline', 'record', svc, '--evidence', ev, '--type', type, '--actor', 'synthetic.engineer1', '--now', NOW, ...extra];
const testRunArgs = ['--node-version', '18.19.1', '--exit-code', '0', '--passed', '42', '--failed', '0', '--skipped', '1', '--duration-ms', '18234', '--command-label', 'npm test'];

describe('baseline init', () => {
  it('F2-A19 creates the layout; the interview has 8 sections and 5 header fields each with [[REQUIRED]]; nothing is written in the service', async () => {
    const svc = expressService();
    const before = snapshotTree(svc);
    const ev = newEvidenceDir();
    const r = await baselineCli(initArgs(svc, ev));
    expect(r.exitCode).toBe(0);
    expect(treeChangesSince(before, svc)).toEqual([]);
    const out = jsonOf(r);
    expect(out).toMatchObject({ schema: 1, kind: 'nexus-baseline-init', service: 'synthetic-express-service', fromMajor: 18, toMajor: 24, thresholds: { weakCoveragePct: 60, minScenarios: 3, minCriticalScenarios: 1, minCharacterizationTests: 5 } });
    expect(out.created).toEqual(['baseline', 'baseline/baseline.json', 'baseline/characterization', 'baseline/interview-notes.md', 'baseline/scenarios.json', 'baseline/test-results']);
    expect(walkFiles(ev).sort()).toEqual(['baseline/baseline.json', 'baseline/interview-notes.md', 'baseline/scenarios.json']);
    const manifest = readJson(MANIFEST(ev));
    expect(manifest).toEqual({ schema: 1, kind: 'nexus-baseline', service: 'synthetic-express-service', fromMajor: 18, toMajor: 24, createdAt: NOW, createdBy: 'synthetic.engineer1', ticket: 'CHG-SYN-0012', nexusVersion: NEXUS_VERSION, thresholds: { weakCoveragePct: 60, minScenarios: 3, minCriticalScenarios: 1, minCharacterizationTests: 5 } });
    expect(readJson(SCEN(ev))).toEqual({ schema: 1, kind: 'nexus-scenarios', service: 'synthetic-express-service', scenarios: [] });
    const notes = readFileSync(INTERVIEW(ev), 'utf8');
    expect(notes).toBe(loadInterviewTemplate());
    expect((notes.match(/^## \d\. /gm) ?? []).length).toBe(8);
    expect((notes.match(/\[\[REQUIRED\]\]/g) ?? []).length).toBe(13);
    for (const field of ['Service', 'Interviewed role', 'Interviewer', 'Date', 'Change ticket']) expect(notes).toContain(`${field}: [[REQUIRED]]`);
    expect(existsSync(path.join(ev, 'baseline', 'test-results'))).toBe(true);
    expect(existsSync(path.join(ev, 'baseline', 'characterization'))).toBe(true);
  });

  it('a fresh baseline is NOT_READY (everything but BL-01 and BL-08 is unmet) until the team fills it in', async () => {
    const { svc, ev } = await initialised({ scenarios: false });
    const out = jsonOf(await check(svc, ev));
    expect(out.verdict).toBe('NOT_READY');
    expect(out.unmet).toEqual(['BL-02', 'BL-03', 'BL-04', 'BL-05', 'BL-06', 'BL-07']);
  });

  it('F2-A20 init twice: the second exits 2 EVIDENCE_EXISTS and the first content is unchanged', async () => {
    const svc = expressService();
    const ev = newEvidenceDir();
    expect((await baselineCli(initArgs(svc, ev))).exitCode).toBe(0);
    const before = snapshotTree(ev);
    const again = await baselineCli(initArgs(svc, ev, ['--ticket', 'CHG-OTHER']));
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('EVIDENCE_EXISTS');
    expect(again.stdout).toBe('');
    expect(treeChangesSince(before, ev)).toEqual([]);
  });

  it('F2-A21 without --from on a service whose package.json has no engines: exit 2 FROM_MAJOR_REQUIRED, nothing created', async () => {
    const svc = expressService();
    mutateJson(path.join(svc, 'package.json'), (v) => { delete v.engines; });
    const ev = newEvidenceDir();
    const r = await baselineCli(['baseline', 'init', svc, '--evidence', ev, '--actor', 'a.b', '--now', NOW]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FROM_MAJOR_REQUIRED');
    expect(existsSync(ev)).toBe(false);
  });

  it('--from is taken from engines.node when exactly one major in 14..23 is allowed; ambiguous ranges need --from', async () => {
    expect(unambiguousMajor('14.x')).toBe(14);
    expect(unambiguousMajor('^16.13.0')).toBe(16);
    expect(unambiguousMajor('18')).toBe(18);
    expect(unambiguousMajor('>=14')).toBeNull();
    expect(unambiguousMajor('>=14 <17')).toBeNull();
    expect(unambiguousMajor('^14 || ^16')).toBeNull();
    expect(unambiguousMajor('>=22.12.0')).toBeNull();
    expect(unambiguousMajor('^24')).toBeNull();
    expect(unambiguousMajor('not a range')).toBeNull();
    const svc = expressService();
    mutateJson(path.join(svc, 'package.json'), (v) => { v.engines = { node: '16.x' }; });
    const ev = newEvidenceDir();
    const r = await baselineCli(['baseline', 'init', svc, '--evidence', ev, '--actor', 'a.b', '--now', NOW]);
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r).fromMajor).toBe(16);
  });

  it.each(['13', '24', 'x', '18.5', ''])('--from %j is refused (FROM_MAJOR_INVALID)', async (from) => {
    const r = await baselineCli(['baseline', 'init', expressService(), '--evidence', newEvidenceDir(), '--from', from, '--actor', 'a.b']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FROM_MAJOR_INVALID');
  });

  it('F2-A16 the evidence folder inside the service directory: exit 2 EVIDENCE_INSIDE_PROJECT, nothing written', async () => {
    const svc = expressService();
    const before = snapshotTree(svc);
    const r = await baselineCli(initArgs(svc, path.join(svc, 'nexus-evidence')));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('EVIDENCE_INSIDE_PROJECT');
    expect(treeChangesSince(before, svc)).toEqual([]);
  });

  it('a missing parent of the evidence folder is EVIDENCE_PARENT_MISSING (a typo does not create a stray tree)', async () => {
    const parent = path.join(tempDir('nx-p-'), 'typo', 'evidence');
    const r = await baselineCli(initArgs(expressService(), parent));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('EVIDENCE_PARENT_MISSING');
    expect(existsSync(path.dirname(parent))).toBe(false);
  });

  it.each([['--min-scenarios', '0'], ['--min-scenarios', '-1'], ['--min-critical', 'x'], ['--weak-coverage-pct', '101'], ['--min-characterization', '1.5']])('a threshold that is not a positive integer (%s %s) is refused', async (flag, value) => {
    const ev = newEvidenceDir();
    const r = await baselineCli(initArgs(expressService(), ev, [flag, value]));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('THRESHOLD_INVALID');
    expect(existsSync(ev)).toBe(false);
  });

  it('thresholds given with flags are stored in baseline.json', async () => {
    const ev = newEvidenceDir();
    const r = await baselineCli(initArgs(expressService(), ev, ['--min-scenarios', '5', '--min-critical', '2', '--weak-coverage-pct', '70', '--min-characterization', '8']));
    expect(r.exitCode).toBe(0);
    expect(readJson(MANIFEST(ev)).thresholds).toEqual({ weakCoveragePct: 70, minScenarios: 5, minCriticalScenarios: 2, minCharacterizationTests: 8 });
  });

  it('an actor or ticket that is not a plain name is refused and not echoed', async () => {
    const bad = await baselineCli(['baseline', 'init', expressService(), '--evidence', newEvidenceDir(), '--from', '18', '--actor', 'John Smith!']);
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr).toContain('ACTOR_INVALID');
    expect(bad.stderr).not.toContain('John');
    const t = await baselineCli(initArgs(expressService(), newEvidenceDir(), ['--ticket', `${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E} x`]));
    expect(t.exitCode).toBe(2);
    expect(seedsIn({ out: t.stdout, err: t.stderr })).toEqual([]);
  });

  it('is deterministic: two inits with the same --now give the same files', async () => {
    const svc = expressService();
    const a = newEvidenceDir(), b = newEvidenceDir();
    await baselineCli(initArgs(svc, a));
    await baselineCli(initArgs(svc, b));
    for (const f of ['baseline/baseline.json', 'baseline/interview-notes.md', 'baseline/scenarios.json']) expect(readFileSync(path.join(a, f), 'utf8')).toBe(readFileSync(path.join(b, f), 'utf8'));
  });

  it('a service directory without a package.json name is refused', async () => {
    const svc = expressService();
    mutateJson(path.join(svc, 'package.json'), (v) => { delete v.name; });
    const r = await baselineCli(initArgs(svc, newEvidenceDir()));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('PACKAGE_UNREADABLE');
  });
});

describe('baseline record --type test-run', () => {
  it('F2-A22 writes TR-001 then TR-002; each file has only whitelisted keys', async () => {
    const { svc, ev } = await initialised();
    const a = await baselineCli(recordArgs(svc, ev, 'test-run', testRunArgs));
    expect(a.exitCode, a.stderr).toBe(0);
    expect(jsonOf(a)).toMatchObject({ kind: 'nexus-baseline-record', type: 'test-run', id: 'TR-001', file: 'baseline/test-results/TR-001.json' });
    const b = await baselineCli(recordArgs(svc, ev, 'test-run', ['--node-version', '18.19.1', '--exit-code', '0', '--passed', '10', '--duration-ms', '5', '--command-label', 'npm run test:unit']));
    expect(jsonOf(b).id).toBe('TR-002');
    const tr1 = readJson(TR(ev));
    expect(Object.keys(tr1)).toEqual(['schema', 'kind', 'runId', 'phase', 'recordedAt', 'recordedBy', 'node', 'command', 'exitCode', 'counts', 'durationMs', 'source', 'logFile']);
    expect(tr1).toEqual({
      schema: 1, kind: 'nexus-test-run', runId: 'TR-001', phase: 'baseline-old', recordedAt: NOW, recordedBy: 'synthetic.engineer1',
      node: { version: '18.19.1', major: 18, source: 'declared' }, command: { label: 'npm test' }, exitCode: 0,
      counts: { passed: 42, failed: 0, skipped: 1, total: 43 }, durationMs: 18234, source: 'manual', logFile: null,
    });
    expect(readJson(TR(ev, '002')).counts).toEqual({ passed: 10, failed: 0, skipped: 0, total: 10 });
  });

  it('numbering is max+1: a gap is allowed and nothing is overwritten', async () => {
    const { svc, ev } = await initialised();
    writeJson(TR(ev, '007'), { x: 1 });
    const r = await baselineCli(recordArgs(svc, ev, 'test-run', testRunArgs));
    expect(jsonOf(r).id).toBe('TR-008');
    expect(readJson(TR(ev, '007'))).toEqual({ x: 1 });
  });

  it('F2-A23 --command-label with "--token": exit 2 LABEL_REJECTED; "abc" is absent from stdout and stderr', async () => {
    const { svc, ev } = await initialised();
    const before = snapshotTree(ev);
    const args = testRunArgs.slice(0, -2);
    const r = await baselineCli(recordArgs(svc, ev, 'test-run', [...args, '--command-label', 'npm test --token abc']));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('LABEL_REJECTED');
    expect(r.stdout + r.stderr).not.toContain('abc');
    expect(r.stdout).toBe('');
    expect(treeChangesSince(before, ev)).toEqual([]);
    for (const label of ['npm test; rm -rf /', 'a'.repeat(81), '', 'npm test\nsecond', 'tok=en']) {
      const x = await baselineCli(recordArgs(svc, ev, 'test-run', [...args, '--command-label', label]));
      expect(x.exitCode).toBe(2);
    }
  });

  it('F2-A24 --env FOO=bar is an unknown option (exit 2); there is no flag that carries an environment value', async () => {
    const { svc, ev } = await initialised();
    const r = await baselineCli(recordArgs(svc, ev, 'test-run', [...testRunArgs, '--env', 'FOO=bar']));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/unknown option/i);
    expect(r.stderr).not.toContain('FOO=bar');
    const help = await baselineCli(['baseline', 'record', '--help']);
    expect(help.stdout).not.toMatch(/--env\b|--token|--password|--secret|--key/);
  });

  it('F2-A25 --junit reads only the numeric attributes: a <failure> message with the seed never appears anywhere', async () => {
    const { svc, ev } = await initialised();
    const junit = path.join(tempDir('nx-junit-'), 'junit.xml');
    writeFileSync(junit, `<?xml version="1.0"?>\r\n<testsuites tests="9" failures="9" time="99">\r\n<testsuite name="${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}" tests="12" failures="1" errors="1" skipped="2" time="3.5">\r\n<testcase name="a" classname="b" time="1"><failure message="${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E} tests=&quot;777&quot;" type="E">tests="555"\n stack</failure></testcase>\r\n<system-out><![CDATA[<testsuite tests="1000" failures="0">${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}]]></system-out>\r\n</testsuite>\r\n</testsuites>\r\n`);
    const audit = path.join(tempDir('nx-audit-'), 'audit.jsonl');
    const r = await baselineCli(recordArgs(svc, ev, 'test-run', ['--node-version', '18.19.1', '--exit-code', '1', '--command-label', 'npm test', '--junit', junit, '--audit-log', audit]));
    expect(r.exitCode, r.stderr).toBe(0);
    const tr = readJson(TR(ev));
    expect(tr.counts).toEqual({ passed: 8, failed: 2, skipped: 2, total: 12 });
    expect(tr.durationMs).toBe(3500);
    expect(tr.source).toBe('junit');
    const everything = { stdout: r.stdout, stderr: r.stderr, audit: readFileSync(audit, 'utf8'), ...Object.fromEntries(walkFiles(ev).map((f) => [f, readFileSync(path.join(ev, f), 'utf8')])) };
    expect(seedsIn(everything)).toEqual([]);
  });

  it('--junit together with --passed is refused; an explicit --duration-ms overrides the JUnit time', async () => {
    const { svc, ev } = await initialised();
    const junit = path.join(tempDir('nx-junit-'), 'j.xml');
    writeFileSync(junit, '<testsuite tests="3" failures="0" skipped="0" time="1.2"/>');
    const both = await baselineCli(recordArgs(svc, ev, 'test-run', ['--node-version', '18.19.1', '--exit-code', '0', '--command-label', 'npm test', '--junit', junit, '--passed', '3']));
    expect(both.exitCode).toBe(2);
    const ok = await baselineCli(recordArgs(svc, ev, 'test-run', ['--node-version', '18.19.1', '--exit-code', '0', '--command-label', 'npm test', '--junit', junit, '--duration-ms', '777']));
    expect(ok.exitCode).toBe(0);
    expect(readJson(TR(ev)).durationMs).toBe(777);
  });

  it('refuses without a node version, with a bad version, a bad phase, or a missing count (and says which flag)', async () => {
    const { svc, ev } = await initialised();
    const run = (args: string[]) => baselineCli(recordArgs(svc, ev, 'test-run', args));
    expect((await run(['--exit-code', '0', '--passed', '1', '--duration-ms', '1', '--command-label', 'x'])).stderr).toContain('--node-version');
    expect((await run(['--node-version', '18', '--exit-code', '0', '--passed', '1', '--duration-ms', '1', '--command-label', 'x'])).exitCode).toBe(2);
    expect((await run([...testRunArgs, '--phase', 'after'])).exitCode).toBe(2);
    expect((await run(['--node-version', '18.0.0', '--exit-code', '0', '--duration-ms', '1', '--command-label', 'x'])).stderr).toContain('--passed');
    expect((await run(['--node-version', '18.0.0', '--exit-code', 'abc', '--passed', '1', '--duration-ms', '1', '--command-label', 'x'])).exitCode).toBe(2);
    expect(readdirSync(path.join(ev, 'baseline', 'test-results'))).toEqual([]);
  });

  it('a run declared on Node 24 is recorded with a warning, and baseline check then rejects it (WRONG_NODE_MAJOR)', async () => {
    const { svc, ev } = await initialised();
    const r = await baselineCli(recordArgs(svc, ev, 'test-run', ['--node-version', '24.1.0', '--exit-code', '0', '--passed', '5', '--duration-ms', '5', '--command-label', 'npm test']));
    expect(r.exitCode).toBe(0);
    expect(r.stderr).toContain('only runs on the OLD Node');
    expect(jsonOf(await check(svc, ev)).rejectedRuns).toEqual([{ runId: 'TR-001', reason: 'WRONG_NODE_MAJOR' }]);
  });

  it('refuses when the evidence is not initialised, the service differs, or the evidence is inside the service', async () => {
    const svc = expressService();
    const empty = newEvidenceDir();
    mkdirSync(empty);
    expect((await baselineCli(recordArgs(svc, empty, 'test-run', testRunArgs))).stderr).toContain('EVIDENCE_NOT_INITIALISED');
    const { ev } = await initialised();
    const other = expressService();
    mutateJson(path.join(other, 'package.json'), (v) => { v.name = 'another'; });
    expect((await baselineCli(recordArgs(other, ev, 'test-run', testRunArgs))).stderr).toContain('SERVICE_MISMATCH');
    const inside = path.join(svc, 'ev');
    mkdirSync(inside);
    expect((await baselineCli(recordArgs(svc, inside, 'test-run', testRunArgs))).stderr).toContain('EVIDENCE_INSIDE_PROJECT');
    expect((await baselineCli(recordArgs(svc, ev, 'nonsense', []))).exitCode).toBe(2);
  });

  it('the junit reader: nested suites are not double counted; a missing time is refused unless --duration-ms is given', () => {
    const nested = '<testsuites><testsuite tests="5" failures="1" skipped="1"><testsuite tests="5" failures="1"/></testsuite><testsuite tests="4" time="2"/></testsuites>';
    expect(parseJunit(nested)).toEqual({ total: 9, failed: 1, skipped: 1, passed: 7, durationMs: 2000 });
    expect(parseJunit('<testsuites tests="3" failures="1"/>')).toMatchObject({ total: 3, failed: 1, durationMs: null });
    expect(() => parseJunit('<root/>')).toThrow(/no <testsuite>/);
    expect(() => parseJunit('<testsuite failures="1"/>')).toThrow(/tests attribute/);
    expect(() => parseJunit('<testsuite tests="2" failures="3"/>')).toThrow(/inconsistent/);
    expect(parseJunit('<!-- <testsuite tests="99"/> --><testsuite tests="2" failures="0"/>').total).toBe(2);
    expect(parseJunit(`<testsuite name='a>b' tests='4' failures='x'/>`)).toMatchObject({ total: 4, failed: 0 });
  });
});

describe('baseline record --type coverage', () => {
  const summary = (pct: number): any => ({ total: { lines: { total: 100, covered: pct, skipped: 0, pct }, statements: { pct: 80 }, functions: { pct: 70.5 }, branches: { pct: 60 } } });

  it('F2-A26 a summary with lines 82.5 is adequate; a missing file is unknown, exit 0, with a warning', async () => {
    const { svc, ev } = await initialised();
    mkdirSync(path.join(svc, 'coverage'));
    writeJson(path.join(svc, 'coverage', 'coverage-summary.json'), summary(82.5));
    const r = await baselineCli(recordArgs(svc, ev, 'coverage', []));
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r)).toMatchObject({ type: 'coverage', file: 'baseline/coverage.json', status: 'adequate' });
    expect(readJson(COVERAGE(ev))).toEqual({ schema: 1, kind: 'nexus-coverage', recordedAt: NOW, source: 'coverage/coverage-summary.json', status: 'adequate', totals: { lines: 82.5, statements: 80, functions: 70.5, branches: 60 }, weakCoveragePct: 60 });
    const { svc: svc2, ev: ev2 } = await initialised();
    const missing = await baselineCli(recordArgs(svc2, ev2, 'coverage', []));
    expect(missing.exitCode).toBe(0);
    expect(missing.stderr).toContain('coverage is recorded as unknown');
    expect(readJson(COVERAGE(ev2))).toMatchObject({ status: 'unknown', weakCoveragePct: 60 });
    expect(readJson(COVERAGE(ev2)).totals).toBeUndefined();
  });

  it('weak below the threshold; an unparsable summary is unknown with COVERAGE_UNPARSABLE; a custom --summary works; the summary is never written', async () => {
    const { svc, ev } = await initialised();
    const file = path.join(tempDir('nx-cov-'), 'cs.json');
    writeJson(file, summary(59.99));
    const before = snapshotTree(svc);
    const r = await baselineCli(recordArgs(svc, ev, 'coverage', ['--summary', file]));
    expect(jsonOf(r).status).toBe('weak');
    expect(readJson(COVERAGE(ev)).source).toBe('cs.json');
    expect(treeChangesSince(before, svc)).toEqual([]);
    const { svc: s2, ev: e2 } = await initialised();
    const bad = path.join(tempDir('nx-cov-'), 'bad.json');
    writeFileSync(bad, '{"total":{"lines":{"pct":"Unknown"}}}');
    const u = await baselineCli(recordArgs(s2, e2, 'coverage', ['--summary', bad]));
    expect(u.exitCode).toBe(0);
    expect(u.stderr).toContain('COVERAGE_UNPARSABLE');
    expect(readJson(COVERAGE(e2)).status).toBe('unknown');
  });

  it('never overwrites: recording coverage twice is refused (FILE_EXISTS)', async () => {
    const { svc, ev } = await initialised();
    expect((await baselineCli(recordArgs(svc, ev, 'coverage', []))).exitCode).toBe(0);
    const again = await baselineCli(recordArgs(svc, ev, 'coverage', []));
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('FILE_EXISTS');
  });
});

describe('baseline record --type characterization', () => {
  it('writes CT-001 then CT-002 with the whitelisted keys; labels are validated and never echoed', async () => {
    const { svc, ev } = await initialised();
    const a = await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', 'Transfer rounding', '--test-ref', 'test/characterization/transfer.spec.js', '--status', 'passing-old', '--scenario-id', 'SC-002']));
    expect(a.exitCode, a.stderr).toBe(0);
    expect(jsonOf(a).id).toBe('CT-001');
    const b = await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', 'Pin two', '--test-ref', 'x.spec.js', '--status', 'planned']));
    expect(jsonOf(b).id).toBe('CT-002');
    const ct = readJson(path.join(ev, 'baseline', 'characterization', 'CT-001.json'));
    expect(ct).toEqual({ schema: 1, kind: 'nexus-characterization', id: 'CT-001', title: 'Transfer rounding', scenarioId: 'SC-002', testRef: 'test/characterization/transfer.spec.js', status: 'passing-old', recordedAt: NOW, recordedBy: 'synthetic.engineer1' });
    expect(readJson(path.join(ev, 'baseline', 'characterization', 'CT-002.json')).scenarioId).toBeUndefined();
    const bad = await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', `x ${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E} \u00e9`, '--test-ref', 'x', '--status', 'planned']));
    expect(bad.exitCode).toBe(2);
    expect(seedsIn({ o: bad.stdout, e: bad.stderr })).toEqual([]);
    expect((await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', 'ok', '--test-ref', 'x', '--status', 'done']))).exitCode).toBe(2);
    expect((await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', 'ok', '--test-ref', 'x', '--status', 'planned', '--scenario-id', '1']))).exitCode).toBe(2);
  });

  it('five passing-old records satisfy BL-07 when coverage is weak (end to end)', async () => {
    const { svc, ev } = await initialised();
    mkdirSync(path.join(svc, 'coverage'));
    writeJson(path.join(svc, 'coverage', 'coverage-summary.json'), { total: { lines: { pct: 30 }, statements: { pct: 30 }, functions: { pct: 30 }, branches: { pct: 30 } } });
    await baselineCli(recordArgs(svc, ev, 'coverage', []));
    for (let i = 1; i <= 5; i++) await baselineCli(recordArgs(svc, ev, 'characterization', ['--title', `Pin ${i}`, '--test-ref', `t${i}.spec.js`, '--status', 'passing-old']));
    const out = jsonOf(await check(svc, ev));
    expect(out.requirements.find((r: any) => r.id === 'BL-07').status).toBe('met');
    expect(out.coverage).toBe('weak');
  });
});

describe('baseline record --type signoff', () => {
  const signoffArgs = (extra: string[] = []): string[] => ['--scope', 'scenarios', '--role', 'domain-owner', '--approver', 'synthetic.domainowner', '--approval-ref', 'APR-SYN-0010', ...extra];

  it('F2-A27 binds to the current canonical hash; identityVerified false; ticket from the manifest', async () => {
    const { svc, ev } = await initialised();
    const r = await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()));
    expect(r.exitCode, r.stderr).toBe(0);
    expect(r.stderr).toContain('ATTESTATION_ONLY');
    const so = readJson(SIG(ev));
    expect(so).toEqual({
      schema: 1, kind: 'nexus-signoff', scope: 'scenarios', role: 'domain-owner', approver: 'synthetic.domainowner', approvalRef: 'APR-SYN-0010', ticket: 'CHG-SYN-0012', decision: 'approved',
      recordedAt: NOW, recordedBy: 'synthetic.engineer1', identityVerified: false, bindsTo: { file: 'baseline/scenarios.json', canonicalSha256: canonicalSha256(readJson(SCEN(ev))) },
    });
    expect(jsonOf(r).identityVerified).toBe(false);
  });

  it('F2-A27 refuses with 0 scenarios (SCENARIOS_EMPTY) and with fewer than minScenarios (SCENARIOS_BELOW_MINIMUM); nothing is written', async () => {
    const { svc, ev } = await initialised({ scenarios: false });
    const empty = await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()));
    expect(empty.exitCode).toBe(2);
    expect(empty.stderr).toContain('SCENARIOS_EMPTY');
    expect(existsSync(SIG(ev))).toBe(false);
    mutateJson(SCEN(ev), (v) => { v.scenarios = [{ id: 'SC-001', title: 'One', kind: 'http', critical: true, tags: [] }]; });
    const few = await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()));
    expect(few.stderr).toContain('SCENARIOS_BELOW_MINIMUM');
    expect(existsSync(SIG(ev))).toBe(false);
  });

  it('F2-A28 approver equal to --actor: exit 2 SEPARATION_OF_DUTIES, nothing written', async () => {
    const { svc, ev } = await initialised();
    const r = await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs(['--approver', 'synthetic.engineer1'])));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('SEPARATION_OF_DUTIES');
    expect(existsSync(SIG(ev))).toBe(false);
  });

  it('refuses another scope or role, a bad approver or approval ref, and an existing sign-off (never overwritten)', async () => {
    const { svc, ev } = await initialised();
    for (const extra of [['--scope', 'plan'], ['--role', 'engineer'], ['--approver', 'bad name'], ['--approval-ref', 'a b']]) {
      const r = await baselineCli(recordArgs(svc, ev, 'signoff', [...signoffArgs(), ...extra]));
      expect(r.exitCode).toBe(2);
    }
    expect((await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()))).exitCode).toBe(0);
    const again = await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()));
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('FILE_EXISTS');
  });

  it('end to end: a typed sign-off does not meet BL-04, and a scenario edit makes it stale', async () => {
    const { svc, ev } = await initialised();
    await baselineCli(recordArgs(svc, ev, 'signoff', signoffArgs()));
    expect(jsonOf(await check(svc, ev)).requirements.find((r: any) => r.id === 'BL-04')).toMatchObject({ status: 'unmet', code: 'IDENTITY_NOT_VERIFIED' });
    mutateJson(SCEN(ev), (v) => { v.scenarios[2].title = 'Statement export changed'; });
    expect(jsonOf(await check(svc, ev)).requirements.find((r: any) => r.id === 'BL-04').code).toBe('SIGNOFF_STALE');
  });
});

describe('baseline record --type scenario-results', () => {
  const sample = (label: 'old' | 'new'): string => path.join(readyEvidence(), 'runs', label, 'scenario-results.json');

  it('copies a normalised version to runs/<runtime>/scenario-results.json', async () => {
    const { svc, ev } = await initialised();
    const src = readJson(sample('old'));
    src.results = src.results.reverse();
    src.results[0].headers = ['x-powered-by', 'content-type', 'content-type'];
    const file = path.join(tempDir('nx-res-'), 'r.json');
    writeJson(file, src);
    const r = await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', file]));
    expect(r.exitCode, r.stderr).toBe(0);
    const written = readJson(path.join(ev, 'runs', 'old', 'scenario-results.json'));
    expect(written.results.map((x: any) => x.id)).toEqual(['SC-001', 'SC-002', 'SC-003', 'SC-004', 'SC-005', 'SC-006']);
    expect(written.results.find((x: any) => x.id === 'SC-006').headers).toEqual(['content-type', 'x-powered-by']);
    expect(Object.keys(written)).toEqual(['schema', 'kind', 'service', 'runtime', 'recordedAt', 'harness', 'results']);
    const again = await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', file]));
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('FILE_EXISTS');
  });

  it('F2-A29 a forbidden "body" key: exit 2 FORBIDDEN_FIELD; the value is never echoed', async () => {
    const { svc, ev } = await initialised();
    const src = readJson(sample('old'));
    src.results[1].body = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E;
    const file = path.join(tempDir('nx-res-'), 'r.json');
    writeJson(file, src);
    const before = snapshotTree(ev);
    const audit = path.join(tempDir('nx-audit-'), 'a.jsonl');
    const r = await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', file, '--audit-log', audit]));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FORBIDDEN_FIELD');
    expect(r.stderr).toContain('"body"');
    expect(seedsIn({ o: r.stdout, e: r.stderr, a: readFileSync(audit, 'utf8') })).toEqual([]);
    expect(treeChangesSince(before, ev)).toEqual([]);
  });

  it('refuses the wrong runtime label, a different service, and an old run on the wrong major', async () => {
    const { svc, ev } = await initialised();
    expect((await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'new', '--file', sample('old')]))).stderr).toContain('RUNTIME_MISMATCH');
    const other = readJson(sample('old'));
    other.service = 'someone-else';
    const f1 = path.join(tempDir('nx-res-'), 'a.json');
    writeJson(f1, other);
    expect((await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', f1]))).stderr).toContain('SERVICE_MISMATCH');
    const wrongMajor = readJson(sample('old'));
    wrongMajor.runtime = { label: 'old', nodeVersion: '16.20.0', nodeMajor: 16 };
    const f2 = path.join(tempDir('nx-res-'), 'b.json');
    writeJson(f2, wrongMajor);
    expect((await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', f2]))).stderr).toContain('RUNTIME_MISMATCH');
    expect((await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'sideways', '--file', f2]))).exitCode).toBe(2);
    expect((await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'new']))).exitCode).toBe(2);
  });

  it('a folder holding scenario-results.json works as --file; a missing file is RESULTS_NOT_FOUND', async () => {
    const { svc, ev } = await initialised();
    const r = await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'new', '--file', path.dirname(sample('new'))]));
    expect(r.exitCode, r.stderr).toBe(0);
    const missing = await baselineCli(recordArgs(svc, ev, 'scenario-results', ['--runtime', 'old', '--file', path.join(tempDir('nx-none-'), 'none.json')]));
    expect(missing.stderr).toContain('RESULTS_NOT_FOUND');
  });
});

describe('nothing but the evidence folder is ever written', () => {
  it('init, record and check never change the service directory', async () => {
    const svc = expressService();
    const before = snapshotTree(svc);
    const ev = newEvidenceDir();
    await baselineCli(initArgs(svc, ev));
    await baselineCli(recordArgs(svc, ev, 'test-run', testRunArgs));
    await baselineCli(recordArgs(svc, ev, 'coverage', []));
    await check(svc, ev);
    expect(treeChangesSince(before, svc)).toEqual([]);
    expect(makeServiceCopy('express-service')).toBeTruthy();
  });
});
