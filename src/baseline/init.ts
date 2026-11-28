import { existsSync, lstatSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { NEXUS_VERSION } from '../core/p3-compat.js';
import { resolveActor } from '../core/roles.js';
import { ensureDir, evidencePaths, readServicePackage, rel, resolveEvidence, serialiseEvidence, unambiguousMajor, writeNewFile } from './io.js';
import { loadInterviewTemplate } from './interview.js';
import { BASELINE_FROM_MAX, BASELINE_FROM_MIN, BASELINE_TO, BaselineError, DEFAULT_THRESHOLDS, ManifestSchema, NAME_RE, SERVICE_RE, TICKET_RE, type Manifest } from './schema.js';

/**
 * `nexus baseline init` (SPEC 2.4): creates the evidence layout below `<evidence>`. Nothing is written inside the service directory. It refuses (exit 2,
 * nothing written) when `<evidence>/baseline` exists, when the evidence folder is inside the service, when its parent is missing, when `--from` is
 * missing and `engines.node` allows no single major in 14..23, or when a threshold is not a positive integer.
 */

export interface InitOptions {
  dir: string;
  evidence: string;
  from?: string | number;
  ticket?: string;
  actor?: string;
  minScenarios?: string | number;
  minCritical?: string | number;
  weakCoveragePct?: string | number;
  minCharacterization?: string | number;
  /** Fixed instant for tests; default the clock. */
  now?: Date;
}

export interface InitResult {
  service: string;
  fromMajor: number;
  thresholds: Manifest['thresholds'];
  /** Created files and folders, relative to the evidence folder, `/`-separated, sorted. */
  created: string[];
}

export function positiveInt(value: string | number | undefined, fallback: number, flag: string, max: number): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' ? value : /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > max) throw new BaselineError('THRESHOLD_INVALID', `${flag} must be a positive integer (1..${max})`);
  return n;
}

export function validActor(explicit: string | undefined): string {
  const actor = resolveActor(explicit);
  if (!NAME_RE.test(actor)) throw new BaselineError('ACTOR_INVALID', 'the actor name must be 1 to 64 letters, digits, . _ @ - (give --actor or set NEXUS_ACTOR)');
  return actor;
}

export function validTicket(ticket: string | undefined, flag = '--ticket'): string | null {
  if (ticket === undefined) return null;
  if (!TICKET_RE.test(ticket)) throw new BaselineError('VALUE_REJECTED', `${flag} must be 1 to 64 letters, digits, . _ : - (the value is not shown)`);
  return ticket;
}

export function initBaseline(o: InitOptions): InitResult {
  const dir = path.resolve(o.dir);
  let st;
  try { st = lstatSync(dir); } catch { st = null; }
  if (st === null || !st.isDirectory()) throw new BaselineError('PACKAGE_UNREADABLE', 'the service directory does not exist');
  const pkg = readServicePackage(dir);
  if (pkg.name === null || !SERVICE_RE.test(pkg.name)) throw new BaselineError('PACKAGE_UNREADABLE', 'package.json has no usable "name" (letters, digits and @ . _ ~ / -)');

  const root = resolveEvidence(dir, o.evidence, { mustExist: false });
  const p = evidencePaths(root);
  if (existsSync(p.baseline)) throw new BaselineError('EVIDENCE_EXISTS', 'the evidence folder already has a baseline folder; there is no force flag: move or delete it yourself if it must be recreated');

  let fromMajor: number;
  if (o.from !== undefined) {
    const n = typeof o.from === 'number' ? o.from : /^\d{1,3}$/.test(String(o.from).trim()) ? Number(String(o.from).trim()) : NaN;
    if (!Number.isInteger(n) || n < BASELINE_FROM_MIN || n > BASELINE_FROM_MAX) throw new BaselineError('FROM_MAJOR_INVALID', `--from must be a Node major from ${BASELINE_FROM_MIN} to ${BASELINE_FROM_MAX}`);
    fromMajor = n;
  } else {
    const guess = unambiguousMajor(pkg.enginesNode);
    if (guess === null) throw new BaselineError('FROM_MAJOR_REQUIRED', `--from is required: engines.node does not name exactly one major from ${BASELINE_FROM_MIN} to ${BASELINE_FROM_MAX}`);
    fromMajor = guess;
  }

  const thresholds = {
    weakCoveragePct: positiveInt(o.weakCoveragePct, DEFAULT_THRESHOLDS.weakCoveragePct, '--weak-coverage-pct', 100),
    minScenarios: positiveInt(o.minScenarios, DEFAULT_THRESHOLDS.minScenarios, '--min-scenarios', 1000),
    minCriticalScenarios: positiveInt(o.minCritical, DEFAULT_THRESHOLDS.minCriticalScenarios, '--min-critical', 1000),
    minCharacterizationTests: positiveInt(o.minCharacterization, DEFAULT_THRESHOLDS.minCharacterizationTests, '--min-characterization', 1000),
  };
  const actor = validActor(o.actor);
  const ticket = validTicket(o.ticket);
  const createdAt = (o.now ?? new Date()).toISOString();

  const manifest = ManifestSchema.parse({ schema: 1, kind: 'nexus-baseline', service: pkg.name, fromMajor, toMajor: BASELINE_TO, createdAt, createdBy: actor, ticket, nexusVersion: NEXUS_VERSION, thresholds });
  // Everything is serialised (and egress-checked) BEFORE anything is created, so a refusal leaves nothing behind.
  const manifestText = serialiseEvidence(manifest);
  const scenariosText = serialiseEvidence({ schema: 1, kind: 'nexus-scenarios', service: pkg.name, scenarios: [] });
  const interviewText = loadInterviewTemplate();

  if (!existsSync(root)) {
    try { mkdirSync(root); } catch (e) { throw new BaselineError('EVIDENCE_PARENT_MISSING', `cannot create the evidence folder: ${(e as NodeJS.ErrnoException).code ?? 'error'}`); }
  }
  try { mkdirSync(p.baseline); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new BaselineError('EVIDENCE_EXISTS', 'the evidence folder already has a baseline folder');
    throw new BaselineError('OUT_REFUSED', `cannot create the baseline folder: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
  }
  ensureDir(p.testResults);
  ensureDir(p.characterization);
  writeNewFile(p.manifest, manifestText);
  writeNewFile(p.interview, interviewText);
  writeNewFile(p.scenarios, scenariosText);

  const created = [p.baseline, p.testResults, p.characterization, p.manifest, p.interview, p.scenarios].map((f) => rel(root, f)).sort();
  return { service: pkg.name, fromMajor, thresholds, created };
}
