import { lstatSync } from 'node:fs';
import path from 'node:path';
import { canonicalSha256 } from '../core/canonical.js';
import { coverageSourceLabel, readCoverageSummary } from './coverage.js';
import { evidencePaths, ensureDir, formatId, nextNumber, readEvidenceJson, readServicePackage, rel, resolveEvidence, serialiseEvidence, writeNewFile, type EvidencePaths } from './io.js';
import { validActor, validTicket } from './init.js';
import { readJunit } from './junit.js';
import { readResults } from './results.js';
import {
  BASELINE_TO, BaselineError, COMMAND_LABEL_RE, LABEL_RE, ManifestSchema, NAME_RE, NODE_VERSION_RE, SCENARIO_ID_RE, ScenariosFileSchema, TEST_REF_RE, TICKET_RE,
  type Manifest,
} from './schema.js';

/**
 * `nexus baseline record` (SPEC 2.4): writes ONE new file per call, never overwrites (`wx`), standard egress check on the JSON first. The record types:
 * test-run (numbers from flags or from the numeric attributes of a JUnit file), coverage, characterization, signoff (human-only), scenario-results.
 * Every value that is free text is validated against a label regex and is never echoed in an error.
 */

export type RecordType = 'test-run' | 'coverage' | 'characterization' | 'signoff' | 'scenario-results';
export const RECORD_TYPES: readonly RecordType[] = ['test-run', 'coverage', 'characterization', 'signoff', 'scenario-results'];

export interface RecordOptions {
  dir: string;
  evidence: string;
  type: string;
  actor?: string;
  now?: Date;
  // test-run
  phase?: string;
  nodeVersion?: string;
  exitCode?: string | number;
  passed?: string | number;
  failed?: string | number;
  skipped?: string | number;
  durationMs?: string | number;
  commandLabel?: string;
  junit?: string;
  // coverage
  summary?: string;
  // characterization
  title?: string;
  testRef?: string;
  status?: string;
  scenarioId?: string;
  // signoff
  scope?: string;
  role?: string;
  approver?: string;
  approvalRef?: string;
  ticket?: string;
  // scenario-results
  runtime?: string;
  file?: string;
}

export interface RecordResult {
  type: RecordType;
  id: string | null;
  /** The new file, relative to the evidence folder. */
  file: string;
  /** Informational lines (printed as notes). */
  warnings: string[];
  /** Extra facts of the record that are safe to print. */
  info: Record<string, unknown>;
}

function intValue(v: string | number | undefined, flag: string, opts: { min?: number; max?: number; required?: boolean; fallback?: number } = {}): number {
  if (v === undefined) {
    if (opts.fallback !== undefined) return opts.fallback;
    throw new BaselineError('VALUE_REJECTED', `${flag} is required`);
  }
  const n = typeof v === 'number' ? v : /^-?\d{1,10}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN;
  const min = opts.min ?? 0;
  const max = opts.max ?? 1_000_000_000;
  if (!Number.isInteger(n) || n < min || n > max) throw new BaselineError('VALUE_REJECTED', `${flag} must be an integer from ${min} to ${max} (the value is not shown)`);
  return n;
}

function loadManifest(p: EvidencePaths, serviceName: string | null): Manifest {
  const r = readEvidenceJson(p.manifest);
  if (r.status === 'missing') throw new BaselineError('EVIDENCE_NOT_INITIALISED', 'baseline/baseline.json was not found: run "nexus baseline init" first');
  if (r.status === 'error') throw new BaselineError('MANIFEST_UNREADABLE', `baseline/baseline.json: ${r.message}`);
  const parsed = ManifestSchema.safeParse(r.value);
  if (!parsed.success) throw new BaselineError('SCHEMA', 'baseline/baseline.json does not pass its schema');
  if (serviceName === null || parsed.data.service !== serviceName) throw new BaselineError('SERVICE_MISMATCH', 'the service name in baseline.json differs from the package name in the service directory');
  return parsed.data;
}

/** Write `<folder>/<PREFIX>-NNN.json` with the next free number; a race (EEXIST) retries with the following number. */
function writeNumbered(folder: string, prefix: 'TR' | 'CT', build: (id: string) => unknown): { id: string; file: string } {
  ensureDir(folder);
  let n = nextNumber(folder, prefix);
  for (let attempt = 0; attempt < 25; attempt++, n++) {
    const id = formatId(prefix, n);
    const file = path.join(folder, `${id}.json`);
    const text = serialiseEvidence(build(id));
    try { writeNewFile(file, text); return { id, file }; } catch (e) {
      if (e instanceof BaselineError && e.code === 'FILE_EXISTS') continue;
      throw e;
    }
  }
  throw new BaselineError('FILE_EXISTS', `no free ${prefix} number could be used`);
}

function labelRejected(flag: string): BaselineError {
  return new BaselineError('LABEL_REJECTED', `${flag} was rejected: it does not match the allowed label shape (the value is not shown)`);
}

export function recordBaseline(o: RecordOptions): RecordResult {
  if (!(RECORD_TYPES as readonly string[]).includes(o.type)) throw new BaselineError('USAGE', `--type must be one of: ${RECORD_TYPES.join(', ')}`);
  const type = o.type as RecordType;
  const dir = path.resolve(o.dir);
  let st;
  try { st = lstatSync(dir); } catch { st = null; }
  if (st === null || !st.isDirectory()) throw new BaselineError('PACKAGE_UNREADABLE', 'the service directory does not exist');
  const root = resolveEvidence(dir, o.evidence, { mustExist: true });
  const p = evidencePaths(root);
  const pkg = readServicePackage(dir);
  const manifest = loadManifest(p, pkg.name);
  const actor = validActor(o.actor);
  const recordedAt = (o.now ?? new Date()).toISOString();

  switch (type) {
    case 'test-run': return recordTestRun(o, root, p, manifest, actor, recordedAt);
    case 'coverage': return recordCoverage(o, root, p, manifest, dir, recordedAt);
    case 'characterization': return recordCharacterization(o, root, p, actor, recordedAt);
    case 'signoff': return recordSignoff(o, root, p, manifest, actor, recordedAt);
    case 'scenario-results': return recordScenarioResults(o, root, p, manifest);
  }
}

function recordTestRun(o: RecordOptions, root: string, p: EvidencePaths, _manifest: Manifest, actor: string, recordedAt: string): RecordResult {
  const phase = o.phase ?? 'baseline-old';
  if (phase !== 'baseline-old') throw new BaselineError('VALUE_REJECTED', '--phase must be baseline-old');
  if (o.nodeVersion === undefined || !NODE_VERSION_RE.test(o.nodeVersion)) throw new BaselineError('VALUE_REJECTED', '--node-version is required and must look like 18.19.1 (the value is not shown)');
  if (o.commandLabel === undefined) throw new BaselineError('VALUE_REJECTED', '--command-label is required');
  if (!COMMAND_LABEL_RE.test(o.commandLabel) || o.commandLabel.includes('--')) throw labelRejected('--command-label');
  const exitCode = intValue(o.exitCode, '--exit-code', { min: -1, max: 4294967295 });

  let passed: number, failed: number, skipped: number, durationMs: number;
  let source: 'junit' | 'manual';
  const warnings: string[] = [];
  if (o.junit !== undefined) {
    if (o.passed !== undefined || o.failed !== undefined || o.skipped !== undefined) throw new BaselineError('VALUE_REJECTED', 'give either --junit or --passed/--failed/--skipped, not both');
    const j = readJunit(o.junit);
    passed = j.passed; failed = j.failed; skipped = j.skipped;
    durationMs = o.durationMs !== undefined ? intValue(o.durationMs, '--duration-ms') : (j.durationMs ?? NaN);
    if (!Number.isFinite(durationMs)) throw new BaselineError('VALUE_REJECTED', 'the JUnit file has no time attribute: give --duration-ms');
    source = 'junit';
  } else {
    passed = intValue(o.passed, '--passed');
    failed = intValue(o.failed, '--failed', { fallback: 0 });
    skipped = intValue(o.skipped, '--skipped', { fallback: 0 });
    durationMs = intValue(o.durationMs, '--duration-ms');
    source = 'manual';
  }
  const major = Number(o.nodeVersion.split('.')[0]);
  if (major >= BASELINE_TO) warnings.push(`this run declares Node ${BASELINE_TO} or later: only runs on the OLD Node count for the baseline (baseline check will reject it)`);
  const written = writeNumbered(p.testResults, 'TR', (id) => ({
    schema: 1, kind: 'nexus-test-run', runId: id, phase, recordedAt, recordedBy: actor,
    node: { version: o.nodeVersion, major, source: 'declared' },
    command: { label: o.commandLabel },
    exitCode,
    counts: { passed, failed, skipped, total: passed + failed + skipped },
    durationMs, source, logFile: null,
  }));
  return { type: 'test-run', id: written.id, file: rel(root, written.file), warnings, info: { counts: { passed, failed, skipped, total: passed + failed + skipped }, exitCode, source } };
}

function recordCoverage(o: RecordOptions, root: string, p: EvidencePaths, manifest: Manifest, dir: string, recordedAt: string): RecordResult {
  const isDefault = o.summary === undefined;
  const summaryFile = isDefault ? path.join(dir, 'coverage', 'coverage-summary.json') : path.resolve(o.summary!);
  const read = readCoverageSummary(summaryFile, manifest.thresholds.weakCoveragePct);
  const warnings: string[] = [];
  if (read.missing) warnings.push('the coverage summary was not found: coverage is recorded as unknown (write characterization tests instead)');
  else if (read.unparsable) warnings.push('COVERAGE_UNPARSABLE: the coverage summary could not be used: coverage is recorded as unknown');
  const record: Record<string, unknown> = {
    schema: 1, kind: 'nexus-coverage', recordedAt, source: coverageSourceLabel(summaryFile, isDefault), status: read.status,
  };
  if (read.totals !== undefined) record.totals = read.totals;
  record.weakCoveragePct = manifest.thresholds.weakCoveragePct;
  writeNewFile(p.coverage, serialiseEvidence(record));
  return { type: 'coverage', id: null, file: rel(root, p.coverage), warnings, info: { status: read.status, note: 'coverage is a hint about test depth, not a proof of behaviour' } };
}

function recordCharacterization(o: RecordOptions, root: string, p: EvidencePaths, actor: string, recordedAt: string): RecordResult {
  if (o.title === undefined || !LABEL_RE.test(o.title)) throw labelRejected('--title');
  if (o.testRef === undefined || !TEST_REF_RE.test(o.testRef)) throw labelRejected('--test-ref');
  if (o.status !== 'planned' && o.status !== 'passing-old') throw new BaselineError('VALUE_REJECTED', '--status must be planned or passing-old');
  if (o.scenarioId !== undefined && !SCENARIO_ID_RE.test(o.scenarioId)) throw new BaselineError('VALUE_REJECTED', '--scenario-id must look like SC-001');
  const written = writeNumbered(p.characterization, 'CT', (id) => {
    const rec: Record<string, unknown> = { schema: 1, kind: 'nexus-characterization', id, title: o.title };
    if (o.scenarioId !== undefined) rec.scenarioId = o.scenarioId;
    rec.testRef = o.testRef; rec.status = o.status; rec.recordedAt = recordedAt; rec.recordedBy = actor;
    return rec;
  });
  return { type: 'characterization', id: written.id, file: rel(root, written.file), warnings: [], info: { status: o.status } };
}

function recordSignoff(o: RecordOptions, root: string, p: EvidencePaths, manifest: Manifest, actor: string, recordedAt: string): RecordResult {
  if (o.scope !== 'scenarios') throw new BaselineError('VALUE_REJECTED', '--scope must be scenarios');
  if (o.role !== 'domain-owner') throw new BaselineError('VALUE_REJECTED', '--role must be domain-owner');
  if (o.approver === undefined || !NAME_RE.test(o.approver)) throw new BaselineError('VALUE_REJECTED', '--approver is required and must be 1 to 64 letters, digits, . _ @ - (the value is not shown)');
  if (o.approvalRef === undefined || !TICKET_RE.test(o.approvalRef)) throw new BaselineError('VALUE_REJECTED', '--approval-ref is required and must be 1 to 64 letters, digits, . _ : - (the value is not shown)');
  if (o.approver === actor) throw new BaselineError('SEPARATION_OF_DUTIES', 'the approver must be a different person from the one recording (--actor)');
  const ticket = o.ticket !== undefined ? validTicket(o.ticket) : manifest.ticket;

  const sc = readEvidenceJson(p.scenarios);
  if (sc.status !== 'ok') throw new BaselineError('SCENARIOS_INVALID', sc.status === 'missing' ? 'baseline/scenarios.json was not found' : `baseline/scenarios.json: ${sc.message}`);
  const parsed = ScenariosFileSchema.safeParse(sc.value);
  if (!parsed.success) throw new BaselineError('SCENARIOS_INVALID', 'baseline/scenarios.json does not pass its schema');
  const n = parsed.data.scenarios.length;
  if (n === 0) throw new BaselineError('SCENARIOS_EMPTY', 'baseline/scenarios.json has no scenario: define the scenarios before the domain owner signs them');
  if (n < manifest.thresholds.minScenarios) throw new BaselineError('SCENARIOS_BELOW_MINIMUM', `baseline/scenarios.json has ${n} scenario(s); at least ${manifest.thresholds.minScenarios} are needed before sign-off`);

  const record = {
    schema: 1, kind: 'nexus-signoff', scope: 'scenarios', role: 'domain-owner', approver: o.approver, approvalRef: o.approvalRef, ticket,
    decision: 'approved', recordedAt, recordedBy: actor, identityVerified: false,
    bindsTo: { file: 'baseline/scenarios.json', canonicalSha256: canonicalSha256(sc.value) },
  };
  writeNewFile(p.signoff, serialiseEvidence(record));
  return {
    type: 'signoff', id: null, file: rel(root, p.signoff),
    warnings: ['ATTESTATION_ONLY: the sign-off records a name, not a verified identity'],
    info: { identityVerified: false, canonicalSha256: record.bindsTo.canonicalSha256 },
  };
}

function recordScenarioResults(o: RecordOptions, root: string, p: EvidencePaths, manifest: Manifest): RecordResult {
  if (o.runtime !== 'old' && o.runtime !== 'new') throw new BaselineError('VALUE_REJECTED', '--runtime must be old or new');
  if (o.file === undefined) throw new BaselineError('VALUE_REJECTED', '--file is required (the results file of your replay harness)');
  const results = readResults(o.file, 'results file');
  if (results.service !== manifest.service) throw new BaselineError('SERVICE_MISMATCH', 'the results file is for a different service than the baseline');
  if (results.runtime.label !== o.runtime) throw new BaselineError('RUNTIME_MISMATCH', `the results file says runtime "${results.runtime.label}", not "${o.runtime}"`);
  if (o.runtime === 'old' && results.runtime.nodeMajor !== manifest.fromMajor) throw new BaselineError('RUNTIME_MISMATCH', `the old results were produced on Node ${results.runtime.nodeMajor}, the baseline says Node ${manifest.fromMajor}`);
  if (o.runtime === 'new' && results.runtime.nodeMajor <= manifest.fromMajor) throw new BaselineError('RUNTIME_MISMATCH', `the new results were produced on Node ${results.runtime.nodeMajor}, which is not newer than the old Node ${manifest.fromMajor}`);
  const dest = path.join(p.runs, o.runtime, 'scenario-results.json');
  const text = serialiseEvidence(results);
  ensureDir(path.dirname(dest));
  writeNewFile(dest, text);
  return { type: 'scenario-results', id: null, file: rel(root, dest), warnings: [], info: { runtime: o.runtime, results: results.results.length } };
}
