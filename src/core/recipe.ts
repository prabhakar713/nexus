import type { SourceFile } from 'ts-morph';
import { newAnalysisProject } from './project.js';
import { applyEdits, type Site, type TextEdit } from './edit.js';

export type Risk = 'low' | 'medium' | 'high';

export type SemanticFixTier =
  | 'safe-auto'
  | 'conditional-auto'
  | 'manual'
  | 'unsupported';

export interface RecipePrecondition {
  minNode?: number;
  maxNode?: number;
  frameworks?: string[];
  requiredPackages?: string[];
  moduleSystem?: 'commonjs' | 'esm' | 'any';
  predicate?: (ctx: RecipeContext) => { ok: boolean; reason?: string };
}

export interface RecipePostcondition {
  verifySyntax?: boolean;
  ensureIdempotent?: boolean;
  customCheck?: (before: string, after: string) => string | null;
}

export interface RecipeExecutionMeta {
  id: string;
  tier: SemanticFixTier;
  priority: number;
  dependsOn: string[];
  conflictsWith: string[];
}

/**
 * Plain project facts a recipe may read (T33, framework extension E1/E3 of the capability design). The runner builds it OUTSIDE the sandbox
 * (src/core/recipe-context.ts) and passes it in as data, so a recipe stays a pure function of (source text, context).
 * Every field is optional: a recipe must behave conservatively when a fact is missing (null or undefined means "unknown", never "no").
 */
export interface RecipeContext {
  /** Target Node major; 24. */
  target?: number;
  /** The lowest Node version the project (or the rung being applied) will run on: an exact semver when declared exactly, else "<major>.0.0". Null when unknown. */
  effectiveNode?: string | null;
  /** The TypeScript version the project depends on (lowest allowed by its range), or null. */
  typescript?: string | null;
  /** The major of @types/node the project depends on, or null. */
  typesNode?: number | null;
  /** Module system of a project-relative file: from its extension, then the nearest package.json "type". 'unknown' when it cannot be told. */
  moduleSystem?: (file: string) => 'commonjs' | 'esm' | 'unknown';
  /** True when the project already writes the node: prefix on built-in imports. */
  styleNodeProtocol?: boolean;
  /**
   * T36: the bank-approved exact Node release (24.x.y) that exact version pins may move to. Null or absent: no approved release is known, so an
   * exact pin is REVIEW and left unchanged. NEXUS never invents it; a value that is not an exact <target>.x.y is ignored by the config recipes.
   */
  pin?: string | null;
  /**
   * T36: where in an upgrade the recipe runs. 'rung' is an intermediate hop (the project still runs on an older Node), 'final' is the last step to the
   * target. engines.node, flag renames, flag removals and inert-flag removal are done only at 'final'. Absent means 'final' (a direct, explicit run).
   */
  stage?: 'rung' | 'final';
  /**
   * Optional `--type-aware` lookup (only set when `nexus run --type-aware` loads `tsconfig.json`).
   * Pure callback so recipes never import `fs` or `ts.Program`.
   */
  typeOfExpr?: (file: string, start: number, end: number) => 'string' | 'number' | 'unknown';
}

/** The file path a recipe is analysing is on the SourceFile (sf.getFilePath()); the context is the project-level data. */
export const NO_CONTEXT: RecipeContext = {};

/**
 * A deterministic code transformation. It must be binding-aware, idempotent and covered by tests
 * (changes, must-not-change, idempotency). `analyse` is a pure function of the parsed source text: it never mutates
 * the file and never touches the file system or network (enforced by test/sandbox.test.ts).
 */
export interface Recipe<Acc = unknown> {
  id: string;
  description: string;
  /** Node.js major in which the old API was deprecated or removed, for the knowledge base link. */
  appliesTo: number;
  risk: Risk;
  /** True when the recipe could touch financial calculation, rounding, authorization, ordering or idempotency. Such recipes need domain-owner approval. */
  bankingSensitive: boolean;
  /**
   * Lowest Node semver on which the REPLACEMENT this recipe writes exists. When the project's effective runtime is lower, the runner turns every
   * SAFE site into a REVIEW site with reason output-floor-not-met (see applyOutputFloor). Absent means the replacement works everywhere.
   */
  outputFloor?: string;
  /** Source majors on which the old code can occur (informational; used by hop planning). */
  affects?: number[];
  /** Human-friendly display name. */
  name?: string;
  /** Explicit source Node.js major versions this recipe applies to. */
  sourceVersions?: number[];
  /** Explicit target Node.js major versions this recipe targets. */
  targetVersions?: number[];
  /** Framework constraints (e.g. ['express', 'fastify']). */
  frameworks?: string[];
  /** Recipe IDs that must run before this recipe. */
  dependsOn?: string[];
  /** Recipe IDs mutually exclusive with this recipe. */
  conflictsWith?: string[];
  /** Higher priority wins tie-breaks & overlap resolution (default 0). */
  priority?: number;
  /** Preconditions checked before applying SAFE rewrites. */
  preconditions?: RecipePrecondition;
  /** Postconditions checked after applying edits. */
  postconditions?: RecipePostcondition;
  /** Semantic classification tier of this recipe. */
  fixTier?: SemanticFixTier;
  /** Optional two-phase ScanningRecipe hooks (adapted from OpenRewrite ScanningRecipe). */
  createAccumulator?: () => Acc;
  scan?: (sf: SourceFile, ctx: RecipeContext, acc: Acc) => void;
  finish?: (acc: Acc, ctx: RecipeContext) => Record<string, unknown> | void;
  /** Every place the recipe looked at, with a confidence. Only SAFE sites carry edits. Offsets refer to the text of `sf`. `ctx` is optional project data; without it the recipe must stay conservative. */
  analyse(sf: SourceFile, ctx?: RecipeContext): Site[];
  /** Mutates the source file in place with the SAFE sites only and returns the number of rewrites (cleanups are not counted). */
  apply(sf: SourceFile): number;
}

export type RecipeMeta = Omit<Recipe, 'analyse' | 'apply'>;

export function safeEdits(sites: Site[]): TextEdit[] {
  return sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
}

export function countRewrites(sites: Site[]): number {
  return sites.filter((s) => s.confidence === 'SAFE' && !s.cleanup).length;
}

/** Compare an effective runtime with a floor. A major-only runtime is compared by major (the minor is unknown), an exact one in full. */
export function meetsFloor(effectiveNode: string | null | undefined, floor: string | undefined): boolean {
  if (!floor || !effectiveNode) return true; // nothing declared or nothing known: not downgraded (recorded in DECISIONS D46)
  const eff = effectiveNode.split('.').map((x) => Number(x));
  const fl = floor.split('.').map((x) => Number(x));
  if (eff.some((n) => !Number.isFinite(n)) || fl.some((n) => !Number.isFinite(n))) return false; // unreadable: fail closed
  const exact = effectiveNode.split('.').length >= 3 && !effectiveNode.endsWith('.0.0');
  if (!exact) return (eff[0] ?? 0) >= (fl[0] ?? 0);
  for (let i = 0; i < 3; i++) {
    const a = eff[i] ?? 0;
    const b = fl[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** Evaluate recipe preconditions against the supplied context. Pure. */
export function evaluatePreconditions(
  recipe: Pick<Recipe, 'preconditions'>,
  ctx?: RecipeContext,
): { ok: boolean; reason?: string } {
  const pre = recipe.preconditions;
  if (!pre) return { ok: true };
  if (ctx?.effectiveNode) {
    const major = Number(ctx.effectiveNode.split('.')[0]);
    if (Number.isFinite(major)) {
      if (pre.minNode !== undefined && major < pre.minNode) {
        return { ok: false, reason: `precondition-min-node-${pre.minNode}` };
      }
      if (pre.maxNode !== undefined && major > pre.maxNode) {
        return { ok: false, reason: `precondition-max-node-${pre.maxNode}` };
      }
    }
  }
  if (pre.predicate) {
    const res = pre.predicate(ctx ?? NO_CONTEXT);
    if (!res.ok) return res;
  }
  return { ok: true };
}

/** Turn SAFE sites into REVIEW sites (no edits) when the replacement does not exist on the project's runtime or preconditions fail. Pure. */
export function applyOutputFloor(recipe: Pick<Recipe, 'outputFloor' | 'preconditions'>, sites: Site[], ctx?: RecipeContext): Site[] {
  const preCheck = evaluatePreconditions(recipe, ctx);
  const floorOk = !recipe.outputFloor || meetsFloor(ctx?.effectiveNode, recipe.outputFloor);
  if (preCheck.ok && floorOk) return sites;
  const reason = !preCheck.ok ? (preCheck.reason ?? 'precondition-failed') : 'output-floor-not-met';
  const out: Site[] = [];
  for (const s of sites) {
    if (s.confidence !== 'SAFE') out.push(s);
    else if (!s.cleanup) out.push({ confidence: 'REVIEW', reason, startLine: s.startLine, endLine: s.endLine, edits: [] }); // a cleanup site is dropped with its rewrite
  }
  return out;
}

export function defineRecipe(meta: RecipeMeta, analyse: (sf: SourceFile, ctx?: RecipeContext) => Site[]): Recipe {
  return {
    ...meta,
    analyse(sf: SourceFile, ctx?: RecipeContext): Site[] { return applyOutputFloor(meta, analyse(sf, ctx), ctx); },
    apply(sf: SourceFile): number {
      const sites = analyse(sf);
      const edits = safeEdits(sites);
      if (edits.length > 0) sf.replaceWithText(applyEdits(sf.getFullText(), edits));
      return countRewrites(sites);
    },
  };
}

/** Run one analyser on text. Used by the recipe modules' runOnText helpers and by tests. */
export function rewriteText(analyse: (sf: SourceFile, ctx?: RecipeContext) => Site[], file: string, text: string, ctx?: RecipeContext): { text: string; edits: number; sites: Site[] } {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file.startsWith('/') ? file : '/' + file, text);
  const sites = analyse(sf, ctx);
  // The parser may drop a UTF-8 byte-order mark; offsets refer to the parsed text, so edit that and restore the mark.
  const base = sf.getFullText();
  let out = applyEdits(base, safeEdits(sites));
  if (text.startsWith('\uFEFF') && !out.startsWith('\uFEFF')) out = '\uFEFF' + out;
  return { text: out, edits: countRewrites(sites), sites };
}
