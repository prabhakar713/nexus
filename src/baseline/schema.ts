import { z } from 'zod';
import { containsCanary } from '../core/egress.js';
import { TARGET_MAJOR } from '../core/target.js';

/**
 * Evidence schemas of F2 (T42, SPEC phase 3 section 2.3). Every object is `.strict()`: a key outside the whitelist is rejected.
 * No schema holds source text, a request, a response body, a header value, an environment value or a command line: counts, ids, hashes,
 * labels and durations only. Error messages built from these schemas (describeIssues) never contain the offending value.
 */

// ---- shared value shapes -------------------------------------------------------------------------------------------------------

/** Titles and tags (SL-style label rule, ASSUMPTION A-23: ASCII only in v1). */
export const LABEL_RE = /^[A-Za-z0-9 ._:/()+>,-]{1,80}$/;
/** A command label: never the real command line (command lines carry tokens). Must not contain `--` (checked separately). */
export const COMMAND_LABEL_RE = /^[A-Za-z0-9 ._:/@+-]{1,80}$/;
export const TEST_REF_RE = /^[A-Za-z0-9 ._:/()+>,@-]{1,120}$/;
export const SCENARIO_ID_RE = /^SC-[0-9]{3,}$/;
export const RUN_ID_RE = /^TR-[0-9]{3,}$/;
export const CHAR_ID_RE = /^CT-[0-9]{3,}$/;
export const NAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;
export const TICKET_RE = /^[A-Za-z0-9._:-]{1,64}$/;
export const SERVICE_RE = /^[A-Za-z0-9@._~/-]{1,214}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const NODE_VERSION_RE = /^\d{1,3}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,20})?$/;
export const HEADER_NAME_RE = /^[a-z0-9][a-z0-9!#$%&'*+.^_`|~-]{0,99}$/;

export const BASELINE_FROM_MIN = 14;
export const BASELINE_FROM_MAX = 23;
export const BASELINE_TO = TARGET_MAJOR;
export const MAX_EVIDENCE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_RESULTS = 20000;

/** Keys that must never appear in an evidence JSON file (BL-08). Compared case-insensitively. */
export const FORBIDDEN_KEYS: readonly string[] = ['env', 'headerValues', 'body', 'bodyText', 'token', 'password', 'secret', 'authorization', 'cookie', 'url'];
const FORBIDDEN_LOWER = new Set(FORBIDDEN_KEYS.map((k) => k.toLowerCase()));
export const isForbiddenKey = (key: string): boolean => FORBIDDEN_LOWER.has(key.toLowerCase());

/** Reason codes of F2 (the vocabulary is part of the contract; SPEC 2.4 to 2.9). */
export type BaselineCode =
  | 'EVIDENCE_EXISTS' | 'EVIDENCE_INSIDE_PROJECT' | 'EVIDENCE_PARENT_MISSING' | 'EVIDENCE_NOT_FOUND' | 'EVIDENCE_NOT_INITIALISED'
  | 'FROM_MAJOR_REQUIRED' | 'FROM_MAJOR_INVALID' | 'THRESHOLD_INVALID' | 'ACTOR_INVALID' | 'VALUE_REJECTED' | 'LABEL_REJECTED'
  | 'MANIFEST_UNREADABLE' | 'PACKAGE_UNREADABLE' | 'FILE_EXISTS' | 'FILE_TOO_LARGE' | 'NOT_JSON' | 'SYMLINK_REFUSED'
  | 'SCENARIOS_EMPTY' | 'SCENARIOS_BELOW_MINIMUM' | 'SCENARIOS_INVALID' | 'SEPARATION_OF_DUTIES'
  | 'JUNIT_INVALID' | 'COUNTS_INVALID' | 'FORBIDDEN_FIELD' | 'SCHEMA' | 'DUPLICATE_ID' | 'SERVICE_MISMATCH' | 'RUNTIME_MISMATCH'
  | 'RESULTS_NOT_FOUND' | 'OUT_REFUSED' | 'EGRESS_REFUSED' | 'USAGE';

/** An error that a handler turns into exit 2 with the stderr line `<CODE>: <message>`. The message never carries file content. */
export class BaselineError extends Error {
  constructor(readonly code: BaselineCode, message: string) {
    super(message);
    this.name = 'BaselineError';
  }
}

// ---- safe messages -------------------------------------------------------------------------------------------------------------

/** A key name that is safe to print: short identifier-like text that is not itself a secret-looking value. Otherwise a placeholder. */
export function safeKeyName(key: string): string {
  if (/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) && !containsCanary(key) && !/^(?:sk_|pk_|ghp_|gho_|AKIA|eyJ|xox[bp]-|glpat-|Bearer)/.test(key)) return key;
  return '<key withheld>';
}

interface IssueLike { code: string; path: ReadonlyArray<PropertyKey>; keys?: string[] }

/** `results[2].bodySha256: wrong format`: a JSON path and a reason, never the value. Unknown keys are listed through safeKeyName. */
export function describeIssues(issues: ReadonlyArray<IssueLike>, limit = 5): string {
  const parts: string[] = [];
  for (const issue of issues.slice(0, limit)) {
    let p = '';
    for (const seg of issue.path) p += typeof seg === 'number' ? `[${seg}]` : (p === '' ? String(seg) : `.${String(seg)}`);
    if (p === '') p = '(file)';
    let why: string;
    switch (issue.code) {
      case 'invalid_type': why = 'missing or wrong type'; break;
      case 'unrecognized_keys': why = `key outside the whitelist: ${(issue.keys ?? []).map(safeKeyName).join(', ')}`; break;
      case 'invalid_format': why = 'wrong format'; break;
      case 'invalid_value': why = 'not an allowed value'; break;
      case 'too_small': case 'too_big': why = 'out of range'; break;
      default: why = 'invalid';
    }
    parts.push(`${p}: ${why}`);
  }
  if (issues.length > limit) parts.push(`and ${issues.length - limit} more`);
  return parts.join('; ');
}

// ---- primitives ----------------------------------------------------------------------------------------------------------------

/** An ISO-8601 instant with a Z suffix (milliseconds optional), a real calendar date. */
export function isIsoInstantZ(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/.exec(text);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const dt = new Date(t);
  return !Number.isNaN(t) && dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && h < 24 && mi < 60 && s < 60;
}

const ISO = z.string().refine(isIsoInstantZ, 'an ISO-8601 instant ending in Z');
const NAME = z.string().regex(NAME_RE);
const INT = z.number().int();
const NONNEG = INT.min(0).max(Number.MAX_SAFE_INTEGER);
const PCT = z.number().min(0).max(100);

// ---- baseline.json -------------------------------------------------------------------------------------------------------------

export const ThresholdsSchema = z.object({
  weakCoveragePct: INT.min(1).max(100),
  minScenarios: INT.min(1).max(1000),
  minCriticalScenarios: INT.min(1).max(1000),
  minCharacterizationTests: INT.min(1).max(1000),
}).strict();

export const ManifestSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-baseline'),
  service: z.string().regex(SERVICE_RE),
  fromMajor: INT.min(BASELINE_FROM_MIN).max(BASELINE_FROM_MAX),
  toMajor: z.literal(BASELINE_TO),
  createdAt: ISO,
  createdBy: NAME,
  ticket: z.string().regex(TICKET_RE).nullable(),
  nexusVersion: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]{1,30})?$/),
  thresholds: ThresholdsSchema,
}).strict();
export type Manifest = z.infer<typeof ManifestSchema>;

export const DEFAULT_THRESHOLDS = { weakCoveragePct: 60, minScenarios: 3, minCriticalScenarios: 1, minCharacterizationTests: 5 } as const;

// ---- scenarios.json ------------------------------------------------------------------------------------------------------------

export const ScenarioSchema = z.object({
  id: z.string().regex(SCENARIO_ID_RE),
  title: z.string().regex(LABEL_RE),
  kind: z.enum(['http', 'message', 'job', 'function']),
  critical: z.boolean(),
  tags: z.array(z.string().regex(LABEL_RE)).max(20),
}).strict();

export const ScenariosFileSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-scenarios'),
  service: z.string().regex(SERVICE_RE).optional(),
  scenarios: z.array(ScenarioSchema).max(5000),
}).strict().superRefine((file, ctx) => {
  const seen = new Set<string>();
  file.scenarios.forEach((s, i) => {
    if (seen.has(s.id)) ctx.addIssue({ code: 'custom', path: ['scenarios', i, 'id'], message: 'duplicate id' });
    seen.add(s.id);
  });
});
export type ScenariosFile = z.infer<typeof ScenariosFileSchema>;

// ---- scenarios-signoff.json ----------------------------------------------------------------------------------------------------

export const SignoffSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-signoff'),
  scope: z.literal('scenarios'),
  role: z.literal('domain-owner'),
  approver: NAME,
  approvalRef: z.string().regex(TICKET_RE),
  ticket: z.string().regex(TICKET_RE).nullable(),
  decision: z.literal('approved'),
  recordedAt: ISO,
  recordedBy: NAME,
  identityVerified: z.literal(false),
  bindsTo: z.object({ file: z.literal('baseline/scenarios.json'), canonicalSha256: z.string().regex(SHA256_RE) }).strict(),
}).strict();
export type Signoff = z.infer<typeof SignoffSchema>;

// ---- test runs -----------------------------------------------------------------------------------------------------------------

export const TestRunSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-test-run'),
  runId: z.string().regex(RUN_ID_RE),
  phase: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
  recordedAt: ISO,
  recordedBy: NAME,
  node: z.object({ version: z.string().regex(NODE_VERSION_RE), major: INT.min(0).max(999), source: z.literal('declared') }).strict(),
  command: z.object({ label: z.string().regex(COMMAND_LABEL_RE) }).strict(),
  exitCode: INT.min(-1).max(4294967295),
  counts: z.object({ passed: NONNEG, failed: NONNEG, skipped: NONNEG, total: NONNEG }).strict(),
  durationMs: NONNEG,
  source: z.enum(['junit', 'tap', 'manual']),
  logFile: z.null(),
  git: z.object({ head: z.string().regex(/^[0-9a-f]{40}$/), clean: z.boolean() }).strict().optional(),
}).strict().superRefine((run, ctx) => {
  if (run.counts.total !== run.counts.passed + run.counts.failed + run.counts.skipped) ctx.addIssue({ code: 'custom', path: ['counts', 'total'], message: 'total is not passed + failed + skipped' });
  if (Number(run.node.version.split('.')[0]) !== run.node.major) ctx.addIssue({ code: 'custom', path: ['node', 'major'], message: 'major does not match version' });
});
export type TestRun = z.infer<typeof TestRunSchema>;

// ---- coverage.json -------------------------------------------------------------------------------------------------------------

export const CoverageSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-coverage'),
  recordedAt: ISO,
  source: z.string().regex(/^[A-Za-z0-9 ._:/@+-]{1,80}$/),
  status: z.enum(['adequate', 'weak', 'unknown']),
  totals: z.object({ lines: PCT, statements: PCT, functions: PCT, branches: PCT }).strict().optional(),
  weakCoveragePct: INT.min(1).max(100),
}).strict();
export type CoverageRecord = z.infer<typeof CoverageSchema>;

// ---- characterization ----------------------------------------------------------------------------------------------------------

export const CharacterizationSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-characterization'),
  id: z.string().regex(CHAR_ID_RE),
  title: z.string().regex(LABEL_RE),
  scenarioId: z.string().regex(SCENARIO_ID_RE).optional(),
  testRef: z.string().regex(TEST_REF_RE),
  status: z.enum(['planned', 'passing-old']),
  recordedAt: ISO,
  recordedBy: NAME,
}).strict();
export type Characterization = z.infer<typeof CharacterizationSchema>;

// ---- scenario-results.json -----------------------------------------------------------------------------------------------------

export const RESULT_KEYS = ['id', 'status', 'headers', 'bodySha256', 'durationMs'] as const;

export const ScenarioResultSchema = z.object({
  id: z.string().regex(SCENARIO_ID_RE),
  status: INT.min(0).max(599).refine((n) => n === 0 || n >= 100, 'a status 100..599 or 0 for no response'),
  headers: z.array(z.string().regex(HEADER_NAME_RE)).max(200),
  bodySha256: z.string().regex(SHA256_RE),
  durationMs: NONNEG,
}).strict();

export const ResultsFileSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-scenario-results'),
  service: z.string().regex(SERVICE_RE),
  runtime: z.object({ label: z.enum(['old', 'new']), nodeVersion: z.string().regex(NODE_VERSION_RE), nodeMajor: INT.min(0).max(999) }).strict(),
  recordedAt: ISO,
  harness: z.string().regex(LABEL_RE),
  results: z.array(ScenarioResultSchema).max(MAX_RESULTS),
}).strict().superRefine((file, ctx) => {
  if (Number(file.runtime.nodeVersion.split('.')[0]) !== file.runtime.nodeMajor) ctx.addIssue({ code: 'custom', path: ['runtime', 'nodeMajor'], message: 'major does not match version' });
});
export type ResultsFile = z.infer<typeof ResultsFileSchema>;
export type ScenarioResult = z.infer<typeof ScenarioResultSchema>;
