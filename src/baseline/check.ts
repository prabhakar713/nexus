import path from 'node:path';
import { canonicalSha256 } from '../core/canonical.js';
import { egressCheck, type EgressCode } from '../core/egress.js';
import { COVERAGE_HINT, readCoverageSummary, statusFor, type CoverageStatus } from './coverage.js';
import { describeInterview, evaluateInterview } from './interview.js';
import { evidencePaths, listNumbered, readEvidenceJson, readEvidenceText, readServicePackage, rel, resolveEvidence, type EvidencePaths } from './io.js';
import {
  BaselineError, CharacterizationSchema, CoverageSchema, ManifestSchema, ScenariosFileSchema, SignoffSchema, TestRunSchema, isForbiddenKey, safeKeyName, SERVICE_RE,
  type Manifest,
} from './schema.js';

/**
 * `nexus baseline check` (SPEC 2.5): requirements BL-01 to BL-08, read-only.
 *
 * `checkBaseline(dir, evidenceDir, opts)` is the pure function behind the command. It is exported for the CLI seam (`run --require-baseline`) and for the
 * fleet worker (`fleet advance --to baseline-ready`): both call it and look at `report.verdict`.
 *
 * It reads only the files SPEC 2.8 names (baseline.json, interview-notes.md, scenarios.json, scenarios-signoff.json, coverage.json, TR-*.json, CT-*.json,
 * the two scenario-results files and outcomes.json for the hygiene scan) and the service's package.json and coverage/coverage-summary.json.
 * It never prints a line of any file: details are counts, ids and reason codes.
 */

export type RequirementId = 'BL-01' | 'BL-02' | 'BL-03' | 'BL-04' | 'BL-05' | 'BL-06' | 'BL-07' | 'BL-08';
export type RequirementStatus = 'met' | 'unmet' | 'invalid';

export interface Requirement {
  id: RequirementId;
  name: string;
  status: RequirementStatus;
  code: string | null;
  detail: string;
}

export interface RejectedRun { runId: string; reason: 'WRONG_NODE_MAJOR' | 'EXIT_NONZERO' | 'TESTS_FAILED' | 'NO_TESTS' | 'PHASE_MISMATCH' | 'RECORD_INVALID' }

export interface BaselineCheckReport {
  schema: 1;
  kind: 'nexus-baseline-check';
  service: string | null;
  fromMajor: number | null;
  verdict: 'READY' | 'NOT_READY';
  complete: boolean;
  requirements: Requirement[];
  unmet: RequirementId[];
  rejectedRuns: RejectedRun[];
  notes: string[];
  coverage: CoverageStatus;
}

export interface CheckOptions {
  /** Test seam: the clock is never read by check (it needs no "now"). Reserved. */
  now?: Date;
}

const NAMES: Record<RequirementId, string> = {
  'BL-01': 'manifest-valid', 'BL-02': 'interview-complete', 'BL-03': 'scenarios-defined', 'BL-04': 'scenarios-signed',
  'BL-05': 'old-node-tests', 'BL-06': 'coverage-known', 'BL-07': 'characterization', 'BL-08': 'evidence-hygiene',
};

const met = (id: RequirementId, detail: string): Requirement => ({ id, name: NAMES[id], status: 'met', code: null, detail });
const unmet = (id: RequirementId, code: string, detail: string): Requirement => ({ id, name: NAMES[id], status: 'unmet', code, detail });
const invalid = (id: RequirementId, code: string, detail: string): Requirement => ({ id, name: NAMES[id], status: 'invalid', code, detail });

const ruleOf = (code: EgressCode): string => code.toLowerCase().replace(/_/g, '-');
const safeService = (v: string | null): string | null => (v !== null && SERVICE_RE.test(v) ? v : null);

// ---- hygiene (BL-08) -----------------------------------------------------------------------------------------------------------

function findForbiddenKey(value: unknown, depth = 0): string | null {
  if (value === null || typeof value !== 'object' || depth > 100) return null;
  if (Array.isArray(value)) {
    for (const v of value) { const hit = findForbiddenKey(v, depth + 1); if (hit !== null) return hit; }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenKey(k)) return k;
    const hit = findForbiddenKey(v, depth + 1);
    if (hit !== null) return hit;
  }
  return null;
}

/** The named evidence files that exist (paths), in a fixed order. Reads only listings of the two record folders. */
function evidenceFiles(p: EvidencePaths): string[] {
  const files = [p.manifest, p.interview, p.scenarios, p.signoff, p.coverage, ...listNumbered(p.testResults, 'TR').map((e) => e.file), ...listNumbered(p.characterization, 'CT').map((e) => e.file),
    path.join(p.runs, 'old', 'scenario-results.json'), path.join(p.runs, 'new', 'scenario-results.json'), p.outcomes];
  return files;
}

function hygiene(p: EvidencePaths): Requirement {
  const problems: string[] = [];
  let scanned = 0;
  for (const file of evidenceFiles(p)) {
    const r = readEvidenceText(file);
    if (r.status === 'missing') continue;
    scanned++;
    const where = rel(p.root, file);
    if (r.status === 'error') { problems.push(`${where}: ${r.code === 'SYMLINK_REFUSED' ? 'symbolic link' : r.code === 'FILE_TOO_LARGE' ? 'file too large' : 'unreadable'}`); continue; }
    if (file.endsWith('.json')) {
      let parsed: unknown;
      let isJson = true;
      try { parsed = JSON.parse(r.text); } catch { isJson = false; }
      if (isJson) {
        const key = findForbiddenKey(parsed);
        if (key !== null) { problems.push(`${where}: forbidden key "${safeKeyName(key)}"`); continue; }
      }
    }
    const e = egressCheck(r.text, { mode: 'standard' });
    if (!e.ok) problems.push(`${where}: rule ${ruleOf(e.code)}`);
  }
  if (problems.length > 0) return unmet('BL-08', 'EVIDENCE_HYGIENE', problems.slice(0, 10).join('; ') + (problems.length > 10 ? `; and ${problems.length - 10} more` : ''));
  return met('BL-08', `evidence folder is outside the service directory; ${scanned} file(s) scanned, no forbidden key, no secret pattern`);
}

// ---- the check -----------------------------------------------------------------------------------------------------------------

function cannotEvaluate(id: RequirementId): Requirement {
  return invalid(id, 'MANIFEST_INVALID', 'cannot be evaluated: baseline.json does not pass its schema');
}

/**
 * Evaluate BL-01 to BL-08 for the service in `dir` against the evidence in `evidenceDir`.
 * Throws BaselineError (the caller maps it to exit 2) for: evidence inside the service dir or missing (EVIDENCE_INSIDE_PROJECT, EVIDENCE_NOT_FOUND),
 * an unreadable package.json (PACKAGE_UNREADABLE) and a baseline.json that is missing or not JSON (MANIFEST_UNREADABLE). Every other problem is a
 * requirement that is `unmet` or `invalid`, never an exception.
 */
export function checkBaseline(dir: string, evidenceDir: string, _opts: CheckOptions = {}): BaselineCheckReport {
  const serviceDir = path.resolve(dir);
  const root = resolveEvidence(serviceDir, evidenceDir, { mustExist: true });
  const p = evidencePaths(root);
  const pkg = readServicePackage(serviceDir);

  const manifestRead = readEvidenceJson(p.manifest);
  if (manifestRead.status !== 'ok') throw new BaselineError('MANIFEST_UNREADABLE', manifestRead.status === 'missing' ? 'baseline/baseline.json was not found in the evidence folder (run "nexus baseline init" first)' : `baseline/baseline.json: ${manifestRead.message}`);

  const notes: string[] = [];
  const requirements: Requirement[] = [];
  const rejectedRuns: RejectedRun[] = [];

  // BL-01
  const parsedManifest = ManifestSchema.safeParse(manifestRead.value);
  const manifest: Manifest | null = parsedManifest.success ? parsedManifest.data : null;
  if (manifest === null) requirements.push(unmet('BL-01', 'MANIFEST_INVALID', 'baseline.json does not pass its schema (schema 1, fromMajor 14..23, toMajor 24, thresholds)'));
  else if (pkg.name === null || manifest.service !== pkg.name) requirements.push(unmet('BL-01', 'SERVICE_MISMATCH', 'the service name in baseline.json differs from the package name in the service directory'));
  else requirements.push(met('BL-01', `baseline.json schema 1, fromMajor ${manifest.fromMajor}, toMajor ${manifest.toMajor}, service name equals the package name`));

  // BL-02
  const interviewRead = readEvidenceText(p.interview);
  if (interviewRead.status !== 'ok') requirements.push(unmet('BL-02', 'INTERVIEW_INCOMPLETE', interviewRead.status === 'missing' ? 'baseline/interview-notes.md was not found' : 'baseline/interview-notes.md cannot be read'));
  else {
    const ev = evaluateInterview(interviewRead.text);
    requirements.push(ev.complete ? met('BL-02', 'no [[REQUIRED]] marker; header fields filled; all 8 sections non-empty') : unmet('BL-02', 'INTERVIEW_INCOMPLETE', describeInterview(ev)));
  }

  // BL-03 and the hash for BL-04
  const scenariosRead = readEvidenceJson(p.scenarios);
  let scenarioCount = 0;
  let criticalCount = 0;
  let scenariosValid = false;
  if (scenariosRead.status !== 'ok') requirements.push(manifest === null ? cannotEvaluate('BL-03') : unmet('BL-03', 'SCENARIOS_INVALID', scenariosRead.status === 'missing' ? 'baseline/scenarios.json was not found' : `baseline/scenarios.json: ${scenariosRead.message}`));
  else {
    const parsed = ScenariosFileSchema.safeParse(scenariosRead.value);
    if (!parsed.success) requirements.push(manifest === null ? cannotEvaluate('BL-03') : unmet('BL-03', 'SCENARIOS_INVALID', 'baseline/scenarios.json does not pass its schema (unique SC-NNN ids, titles, kind, critical, tags; no other key)'));
    else {
      scenariosValid = true;
      scenarioCount = parsed.data.scenarios.length;
      criticalCount = parsed.data.scenarios.filter((s) => s.critical).length;
      if (manifest === null) requirements.push(cannotEvaluate('BL-03'));
      else {
        const t = manifest.thresholds;
        if (scenarioCount < t.minScenarios) requirements.push(unmet('BL-03', 'SCENARIOS_BELOW_MINIMUM', `${scenarioCount} scenario(s), need at least ${t.minScenarios}; ${criticalCount} critical, need at least ${t.minCriticalScenarios}`));
        else if (criticalCount < t.minCriticalScenarios) requirements.push(unmet('BL-03', 'NO_CRITICAL_SCENARIO', `${criticalCount} critical scenario(s), need at least ${t.minCriticalScenarios}`));
        else requirements.push(met('BL-03', `${scenarioCount} scenarios >= minScenarios ${t.minScenarios}; ${criticalCount} critical >= minCriticalScenarios ${t.minCriticalScenarios}`));
      }
    }
  }

  // BL-04
  {
    const so = readEvidenceJson(p.signoff);
    if (so.status !== 'missing') notes.push('ATTESTATION_ONLY');
    if (so.status === 'missing') requirements.push(unmet('BL-04', 'SCENARIOS_NOT_SIGNED', 'baseline/scenarios-signoff.json was not found'));
    else if (so.status === 'error') requirements.push(unmet('BL-04', 'SIGNOFF_INVALID', `baseline/scenarios-signoff.json: ${so.message}`));
    else {
      const parsed = SignoffSchema.safeParse(so.value);
      if (!parsed.success) requirements.push(unmet('BL-04', 'SIGNOFF_INVALID', 'baseline/scenarios-signoff.json does not pass its schema (role domain-owner, decision approved, identityVerified false, bindsTo)'));
      else {
        const s = parsed.data;
        let current: string | null = null;
        if (scenariosRead.status === 'ok') { try { current = canonicalSha256(scenariosRead.value); } catch { current = null; } }
        if (s.approver === s.recordedBy) requirements.push(unmet('BL-04', 'SEPARATION_OF_DUTIES', 'the approver is the same person as the recorder'));
        else if (current === null || current !== s.bindsTo.canonicalSha256) requirements.push(unmet('BL-04', 'SIGNOFF_STALE', 'scenarios.json changed after the sign-off (its canonical hash differs from the one signed)'));
        else requirements.push(unmet('BL-04', 'IDENTITY_NOT_VERIFIED', `role domain-owner, binds canonical sha256 ${s.bindsTo.canonicalSha256.slice(0, 8)}...${s.bindsTo.canonicalSha256.slice(-4)}, matches the current file; identity not verified (attestation only). The requirement stays unmet until a bank reference is supplied outside NEXUS`));
      }
    }
  }

  // BL-05
  {
    const runs = listNumbered(p.testResults, 'TR');
    const evaluated: Array<{ n: number; id: string; reason: RejectedRun['reason'] | null; phase: string | null }> = [];
    for (const entry of runs) {
      const r = readEvidenceJson(entry.file);
      const parsed = r.status === 'ok' ? TestRunSchema.safeParse(r.value) : null;
      if (parsed === null || !parsed.success || parsed.data.runId !== entry.id) { evaluated.push({ n: entry.n, id: entry.id, reason: 'RECORD_INVALID', phase: null }); continue; }
      const run = parsed.data;
      let reason: RejectedRun['reason'] | null = null;
      if (run.phase !== 'baseline-old') reason = 'PHASE_MISMATCH';
      else if (manifest !== null && run.node.major !== manifest.fromMajor) reason = 'WRONG_NODE_MAJOR';
      else if (run.counts.total < 1) reason = 'NO_TESTS';
      else if (run.counts.failed > 0) reason = 'TESTS_FAILED';
      else if (run.exitCode !== 0) reason = 'EXIT_NONZERO';
      evaluated.push({ n: entry.n, id: entry.id, reason, phase: run.phase });
    }
    if (manifest === null) requirements.push(cannotEvaluate('BL-05'));
    else {
      // The latest record that is a baseline-old run or cannot be read decides: a newer corrupt record is never skipped in favour of an older good one.
      const deciding = [...evaluated].reverse().find((e) => e.phase === 'baseline-old' || e.reason === 'RECORD_INVALID') ?? null;
      if (deciding !== null && deciding.reason === null) requirements.push(met('BL-05', `${deciding.id}: phase baseline-old, node major ${manifest.fromMajor} equals fromMajor, exit 0, no failed test`));
      else {
        if (deciding !== null) rejectedRuns.push({ runId: deciding.id, reason: deciding.reason! });
        else for (const e of evaluated) if (e.reason !== null) rejectedRuns.push({ runId: e.id, reason: e.reason });
        for (const e of evaluated) if (e.reason === 'RECORD_INVALID' && !rejectedRuns.some((r) => r.runId === e.id)) rejectedRuns.push({ runId: e.id, reason: 'RECORD_INVALID' });
        rejectedRuns.sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
        requirements.push(unmet('BL-05', 'NO_VALID_OLD_NODE_TEST_RUN', runs.length === 0 ? 'no test run recorded (baseline/test-results is empty)' : `${rejectedRuns.length} run(s) rejected; the latest baseline-old run decides`));
      }
    }
  }

  // BL-06
  let coverage: CoverageStatus = 'unknown';
  {
    if (manifest === null) requirements.push(cannotEvaluate('BL-06'));
    else {
      const weak = manifest.thresholds.weakCoveragePct;
      const rec = readEvidenceJson(p.coverage);
      let from: 'record' | 'summary' | null = null;
      if (rec.status === 'ok') {
        const parsed = CoverageSchema.safeParse(rec.value);
        if (parsed.success && parsed.data.status !== 'unknown') {
          const c = parsed.data;
          // The recorded totals and the manifest's threshold decide, so a hand-edited status cannot hide weak coverage.
          const recomputed = c.totals !== undefined ? statusFor(c.totals.lines, weak) : c.status;
          if (recomputed !== c.status) notes.push('COVERAGE_STATUS_RECOMPUTED');
          coverage = recomputed;
          from = 'record';
        } else if (!parsed.success) notes.push('COVERAGE_RECORD_INVALID');
      } else if (rec.status === 'error') notes.push('COVERAGE_RECORD_INVALID');
      if (from === null) {
        const summary = readCoverageSummary(path.join(serviceDir, 'coverage', 'coverage-summary.json'), weak);
        if (summary.unparsable) notes.push('COVERAGE_UNPARSABLE');
        if (summary.status !== 'unknown') { coverage = summary.status; from = 'summary'; }
      }
      if (from === null) requirements.push(unmet('BL-06', 'COVERAGE_UNKNOWN', 'coverage.json is absent or unknown and the service has no usable coverage/coverage-summary.json'));
      else requirements.push(met('BL-06', `coverage status ${coverage} (from ${from === 'record' ? 'baseline/coverage.json' : 'the service coverage summary, read-only; nothing written'}); ${COVERAGE_HINT}`));
    }
  }

  // BL-07
  {
    if (manifest === null) requirements.push(cannotEvaluate('BL-07'));
    else {
      let passing = 0;
      let bad = 0;
      for (const entry of listNumbered(p.characterization, 'CT')) {
        const r = readEvidenceJson(entry.file);
        const parsed = r.status === 'ok' ? CharacterizationSchema.safeParse(r.value) : null;
        if (parsed === null || !parsed.success || parsed.data.id !== entry.id) { bad++; continue; }
        if (parsed.data.status === 'passing-old') passing++;
      }
      if (bad > 0) notes.push(`CHARACTERIZATION_RECORD_INVALID:${bad}`);
      const need = manifest.thresholds.minCharacterizationTests;
      if (coverage === 'adequate') requirements.push(met('BL-07', 'met (not required): coverage is adequate'));
      else if (passing >= need) requirements.push(met('BL-07', `${passing} characterization test(s) pass on the old Node (need ${need})`));
      else requirements.push(unmet('BL-07', 'CHARACTERIZATION_REQUIRED', `have ${passing}, need ${need}; coverage is weak or unknown: write at least ${need} characterization tests that pass on the old Node before any change`));
    }
  }

  // BL-08
  requirements.push(hygiene(p));

  const unmetIds = requirements.filter((r) => r.status !== 'met').map((r) => r.id);
  const complete = !requirements.some((r) => r.status === 'invalid');
  return {
    schema: 1,
    kind: 'nexus-baseline-check',
    service: safeService(manifest?.service ?? null) ?? safeService(pkg.name),
    fromMajor: manifest?.fromMajor ?? null,
    verdict: unmetIds.length === 0 ? 'READY' : 'NOT_READY',
    complete,
    requirements,
    unmet: unmetIds,
    rejectedRuns,
    notes: [...new Set(notes)].sort(),
    coverage,
  };
}

/** The gate used by `run --require-baseline` and the fleet worker: ready or not, with the report. Exceptions of checkBaseline propagate (exit 2). */
export function requireBaseline(dir: string, evidenceDir: string, opts: CheckOptions = {}): { ready: boolean; report: BaselineCheckReport; code: 'BASELINE_NOT_READY' | null; message: string } {
  const report = checkBaseline(dir, evidenceDir, opts);
  const ready = report.verdict === 'READY';
  return {
    ready, report,
    code: ready ? null : 'BASELINE_NOT_READY',
    message: ready ? 'baseline is READY' : `BASELINE_NOT_READY: unmet ${report.unmet.join(', ')}; run "nexus baseline check" for the details`,
  };
}

/** Plain-text rendering of a report (`--format text`). Same facts as the JSON; no file content. */
export function renderCheckText(report: BaselineCheckReport): string {
  const lines: string[] = [`baseline check: ${report.verdict}${report.service !== null ? ` (service ${report.service}, from Node ${report.fromMajor ?? '?'})` : ''}`];
  for (const r of report.requirements) lines.push(`${r.id} ${r.name.padEnd(20)} ${r.status.padEnd(7)} ${r.code ?? '-'}${r.detail !== '' ? '  ' + r.detail : ''}`);
  if (report.rejectedRuns.length > 0) lines.push('rejected runs: ' + report.rejectedRuns.map((r) => `${r.runId} ${r.reason}`).join(', '));
  lines.push(`coverage: ${report.coverage}`);
  if (report.notes.length > 0) lines.push('notes: ' + report.notes.join(', '));
  if (report.unmet.length > 0) lines.push('unmet: ' + report.unmet.join(', '));
  return lines.join('\n') + '\n';
}
