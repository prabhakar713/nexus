import { createHash } from 'node:crypto';
import { z } from 'zod';
import { NEXUS_VERSION } from './version.js';

/**
 * The plan file written by `nexus run --plan-out` and read by `nexus apply` (T18).
 * It holds file paths, line numbers, recipe ids, labels and hashes. It never holds source text.
 */
export const PLAN_FORMAT = 1;

const PlannedEditSchema = z.object({
  recipe: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  confidence: z.literal('SAFE'),
}).strict();

const FilePlanSchema = z.object({
  file: z.string().min(1),
  beforeSha256: z.string().regex(/^[0-9a-f]{64}$/),
  afterSha256: z.string().regex(/^[0-9a-f]{64}$/),
  edits: z.array(PlannedEditSchema).min(1),
}).strict();

/**
 * The run context that shaped the edits (T36): the approved pin, the stage and an operator-supplied runtime/target. Without it `nexus apply`
 * could not reproduce a plan made with --pin or --stage. Only values the operator supplied are recorded; project facts are re-read.
 */
const PlanContextSchema = z.object({
  pin: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
  stage: z.enum(['rung', 'final']).optional(),
  effectiveNode: z.string().regex(/^\d+(\.\d+){0,2}$/).optional(),
  target: z.number().int().positive().optional(),
}).strict();

export const PlanSchema = z.object({
  planFormat: z.literal(PLAN_FORMAT),
  nexusVersion: z.string().min(1),
  git: z.object({ head: z.string().regex(/^[0-9a-f]{40,64}$/) }).strict(),
  recipes: z.array(z.string().min(1)).min(1),
  recipeSetHash: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.array(FilePlanSchema),
  context: PlanContextSchema.optional(),
  planDigest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

export type PlanContext = z.infer<typeof PlanContextSchema>;
export type PlannedEdit = z.infer<typeof PlannedEditSchema>;
export type FilePlan = z.infer<typeof FilePlanSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type PlanBody = Omit<Plan, 'planDigest'>;

export const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

/** Hash of the recipe set: the sorted recipe ids and the NEXUS version. A different NEXUS or a different set cannot apply an old plan. */
export function recipeSetHash(recipeIds: string[], version: string = NEXUS_VERSION): string {
  return sha256(`nexus@${version}\n${[...new Set(recipeIds)].sort().join('\n')}\n`);
}

/** Fixed key order, so the digest does not depend on how the file was formatted. */
export function canonicalBody(p: PlanBody): PlanBody {
  return {
    planFormat: p.planFormat,
    nexusVersion: p.nexusVersion,
    git: { head: p.git.head },
    recipes: [...p.recipes],
    recipeSetHash: p.recipeSetHash,
    files: p.files.map((f) => ({
      file: f.file,
      beforeSha256: f.beforeSha256,
      afterSha256: f.afterSha256,
      edits: f.edits.map((e) => ({ recipe: e.recipe, startLine: e.startLine, endLine: e.endLine, confidence: e.confidence })),
    })),
    ...(p.context ? { context: canonicalContext(p.context) } : {}),
  };
}

function canonicalContext(c: PlanContext): PlanContext {
  return {
    ...(c.pin !== undefined ? { pin: c.pin } : {}),
    ...(c.stage !== undefined ? { stage: c.stage } : {}),
    ...(c.effectiveNode !== undefined ? { effectiveNode: c.effectiveNode } : {}),
    ...(c.target !== undefined ? { target: c.target } : {}),
  };
}

/** The digest detects any later change to the file. It is integrity, not authenticity: it is not a signature. */
export function planDigest(body: PlanBody): string {
  return sha256(JSON.stringify(canonicalBody(body)));
}

export function buildPlan(input: { head: string; recipes: string[]; files: FilePlan[]; context?: PlanContext }): Plan {
  const body: PlanBody = {
    planFormat: PLAN_FORMAT,
    nexusVersion: NEXUS_VERSION,
    git: { head: input.head },
    recipes: [...input.recipes],
    recipeSetHash: recipeSetHash(input.recipes),
    files: [...input.files].sort((a, b) => a.file.localeCompare(b.file)),
    ...(input.context && Object.keys(canonicalContext(input.context)).length > 0 ? { context: canonicalContext(input.context) } : {}),
  };
  return { ...canonicalBody(body), planDigest: planDigest(body) };
}

export function parsePlan(text: string): Plan {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('plan file is not valid JSON'); }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`plan file is not a NEXUS plan: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`);
  return parsed.data;
}

const serialise = (f: FilePlan): string => JSON.stringify([f.file, f.beforeSha256, f.afterSha256, f.edits.map((e) => [e.recipe, e.startLine, e.endLine, e.confidence])]);

/** Compare two edit sets by value. Returns the files that differ (names only). */
export function differingFiles(a: FilePlan[], b: FilePlan[]): string[] {
  const ma = new Map(a.map((f) => [f.file, serialise(f)]));
  const mb = new Map(b.map((f) => [f.file, serialise(f)]));
  return [...new Set([...ma.keys(), ...mb.keys()])].filter((n) => ma.get(n) !== mb.get(n)).sort();
}
