/**
 * Upgrade envelope and state schemas (T54, UX design 08 sections 4 and 5; ported from research/capability-design/ux/schemas/upgrade-schemas.zod.mjs).
 * OWNER: the UX-misc worker. The upgrade worker imports these names; they must stay stable:
 *   UpgradeEnvelopeSchema, UpgradeStateSchema, types UpgradeEnvelope, UpgradeState.
 * Rules: every object is strict (unknown fields refused); every path is forward slashes; no field ever holds source text,
 * an environment value, a registry URL or a token. Fields are only ever added (a removal or a type change makes /2).
 * Pure: zod only, no file system, no clock.
 */
import { z } from 'zod';

const NxCode = z.string().regex(/^NX-[EWIRU]\d{3}$/);
const Posix = z.string().refine((s) => !s.includes('\\'), 'forward slashes only');
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const Severity = z.enum(['must-fix', 'requires-testing', 'verify', 'recommended']);
const Confidence = z.enum(['SAFE', 'REVIEW', 'UNPROVEN']);
const StageName = z.enum(['understand', 'baseline', 'plan', 'detect', 'dry-run', 'apply', 'verify', 'evidence']);
const StageStatus = z.enum(['ok', 'warn', 'fail', 'not-run', 'skipped']);
const GateId = z.enum(['environment', 'repository', 'node-version', 'baseline', 'dependencies', 'certificates', 'open-items', 'changes', 'target-tests', 'evidence']);
const TestStage = z.object({ stage: z.enum(['install', 'lint', 'test', 'build']), status: z.enum(['passed', 'failed', 'not-run']), reason: z.string().optional(), exitCode: z.number().int().optional(), durationMs: z.number().int().optional() }).strict();
const TestRun = z.object({ node: z.number().int(), provider: z.enum(['docker', 'path', 'none']), stages: z.array(TestStage), comparison: z.enum(['same', 'newly-failing', 'newly-passing', 'not-comparable']).optional() }).strict();

export const UpgradeEnvelopeSchema = z.object({
  schema: z.literal('nexus.upgrade/1'),
  nexusVersion: z.string(),
  command: z.literal('upgrade'),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  status: z.enum(['complete', 'hop-complete', 'planned', 'paused', 'blocked', 'refused', 'error']),
  run: z.object({ id: z.string().regex(/^\d{8}T\d{6}Z-[0-9a-f]{4}$/), startedAt: z.string(), finishedAt: z.string(), startedBy: z.string(), ticket: z.string().nullable() }).strict(),
  git: z.object({ startHead: z.string(), endHead: z.string(), branch: z.string().nullable() }).strict(),
  verdict: z.enum(['GREEN', 'AMBER', 'RED']).nullable(),
  verdictRule: z.string().regex(/^[RA]\d$/).nullable(),
  verdictReason: z.string().nullable(),
  service: z.object({ name: z.string(), dir: Posix, project: Posix }).strict(),
  node: z.object({
    from: z.number().int().nullable(), fromSource: z.enum(['declared', 'operator']).nullable(), to: z.literal(24),
    sources: z.array(z.object({ file: Posix, kind: z.string(), declared: z.string(), major: z.number().int().nullable() }).strict()),
  }).strict(),
  path: z.object({
    mode: z.enum(['stepwise', 'jump']), currentHop: z.number().int().nullable(),
    hops: z.array(z.object({
      index: z.number().int().min(1), from: z.number().int(), to: z.number().int(), majors: z.array(z.number().int()),
      detectRules: z.array(z.string()), recipes: z.array(z.string()), edits: z.number().int(),
      status: z.enum(['pending', 'planned', 'applied', 'verified', 'failed', 'skipped']),
    }).strict()),
  }).strict(),
  mode: z.object({ apply: z.boolean(), execute: z.boolean(), provider: z.enum(['docker', 'path', 'none']), check: z.boolean(), commit: z.boolean(), allowScripts: z.boolean(), bumpRuntime: z.boolean() }).strict(),
  stages: z.array(z.object({
    name: StageName, hop: z.number().int().nullable(), status: StageStatus, durationMs: z.number().int(), summary: z.string(),
    calls: z.array(z.string()), artifacts: z.array(Posix),
  }).strict()),
  gates: z.array(z.object({ id: GateId, status: z.enum(['green', 'amber', 'red']), detail: z.string(), code: NxCode.optional() }).strict()),
  changes: z.object({
    edits: z.number().int(), files: z.array(z.object({ file: Posix, edits: z.number().int() }).strict()),
    commits: z.array(z.object({ hop: z.number().int(), sha: z.string().regex(/^[0-9a-f]{7,64}$/) }).strict()),
    planDigest: Sha.nullable(), rolledBack: z.boolean(),
  }).strict(),
  openItems: z.array(z.object({
    id: z.string().regex(/^OI-\d{3}$/), kind: z.enum(['FINDING', 'REVIEW', 'UNPROVEN', 'CERT', 'DEPENDENCY', 'RUNTIME']), code: NxCode.nullable(), recipe: z.string().nullable(),
    severity: Severity.nullable(), confidence: Confidence.nullable(), file: Posix, line: z.number().int().nullable(), note: z.string(),
  }).strict()),
  dependencies: z.object({
    lockfileVersion: z.number().int().nullable(), partial: z.boolean(),
    engineBlocked: z.array(z.object({ name: z.string(), version: z.string().nullable(), enginesNode: z.string() }).strict()),
    native: z.array(z.string()), installScripts: z.number().int(), accepted: z.array(z.string()),
    compat: z.object({ evaluated: z.boolean(), checkedOn: z.string().nullable(), staleness: z.enum(['fresh', 'warn', 'degrade', 'fail', 'not-evaluated']), counts: z.object({ blocker: z.number().int(), replace: z.number().int(), upgrade: z.number().int(), verify: z.number().int(), 'unknown-package': z.number().int(), supported: z.number().int() }).strict().nullable() }).strict(),
  }).strict(),
  acceptances: z.array(z.object({ kind: z.enum(['dependency', 'baseline-failure']), subject: z.string(), reason: z.string().nullable() }).strict()),
  certs: z.object({ certificates: z.number().int(), weak: z.number().int(), privateKeys: z.number().int(), cannotInspect: z.number().int() }).strict(),
  tests: z.object({ baseline: TestRun.nullable(), target: TestRun.nullable() }).strict(),
  evidence: z.object({ dir: Posix, manifestSha256: Sha.nullable(), files: z.array(z.object({ path: Posix, sha256: Sha }).strict()) }).strict(),
  errors: z.array(z.object({ code: NxCode, title: z.string(), why: z.string(), fix: z.string().nullable(), file: Posix.nullable(), line: z.number().int().nullable(), exitCode: z.union([z.literal(1), z.literal(2)]) }).strict()),
  next: z.object({ hint: z.string(), command: z.string().nullable() }).strict(),
}).strict();

export const UpgradeStateSchema = z.object({
  schema: z.literal('nexus.upgrade-state/1'),
  runId: z.string().regex(/^\d{8}T\d{6}Z-[0-9a-f]{4}$/),
  nexusVersion: z.string(),
  startedAt: z.string(), updatedAt: z.string(), startedBy: z.string(),
  service: z.object({ name: z.string(), dir: Posix }).strict(),
  ticket: z.string().nullable(),
  git: z.object({ startHead: z.string(), lastHead: z.string(), branch: z.string().nullable() }).strict(),
  from: z.number().int(), fromSource: z.enum(['declared', 'operator']), to: z.literal(24),
  pathMode: z.enum(['stepwise', 'jump']),
  hops: z.array(z.object({
    index: z.number().int().min(1), from: z.number().int(), to: z.number().int(), recipes: z.array(z.string()),
    status: z.enum(['pending', 'planned', 'applied', 'verified', 'failed', 'skipped']),
    stage: StageName.nullable(),
    planFile: Posix.nullable(), planDigest: Sha.nullable(), commit: z.string().nullable(),
    rollbackManifest: z.string().min(1).optional(),
    files: z.array(z.object({ file: Posix, afterSha256: Sha }).strict()),
  }).strict()),
  current: z.object({ hop: z.number().int().nullable(), stage: StageName.nullable() }).strict(),
  acceptances: z.array(z.object({ kind: z.enum(['dependency', 'baseline-failure']), subject: z.string(), reason: z.string().nullable(), at: z.string(), via: z.literal('flag') }).strict()),
  history: z.array(z.object({ hop: z.number().int().nullable(), stage: StageName, status: StageStatus, startedAt: z.string(), finishedAt: z.string() }).strict()),
  artifacts: z.array(z.object({ path: Posix, kind: z.enum(['json', 'log', 'plan', 'report', 'csv', 'sbom']), sha256: Sha }).strict()),
}).strict();

export type UpgradeEnvelope = z.infer<typeof UpgradeEnvelopeSchema>;
export type UpgradeState = z.infer<typeof UpgradeStateSchema>;
export const ENVELOPE_SCHEMA_ID = 'nexus.upgrade/1' as const;
export const STATE_SCHEMA_ID = 'nexus.upgrade-state/1' as const;
