import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { RecipeContext } from '../src/core/recipe.js';

/**
 * The capability-design case corpus (research/capability-design/recipes/cases, copied here unchanged on 2026-11-28 as test/catalogue/cases).
 * 68 case files, one per catalogue item. Many of the 46 non-prototype files were hand-written and never run against any code before T32+.
 * A case may be wrong; when the engine and an official page prove a case wrong, the expectation is changed in the COPY and the reason is
 * recorded in test/catalogue/CASE-CORRECTIONS.md (never silently).
 */
export interface CaseSite { confidence: 'SAFE' | 'REVIEW' | 'UNPROVEN'; reason?: string }
export interface CatalogueCase {
  name: string;
  file: string;
  kind: 'rewrite' | 'unchanged' | 'review' | 'detect';
  input: string;
  output?: string;
  edits?: number;
  sites?: CaseSite[];
  /** Case-file ctx (target, pin, stage, typescript, moduleSystem as a string, styleNodeProtocol). Translate with toRecipeContext. */
  ctx?: { target?: number; pin?: string | null; stage?: 'rung' | 'final'; typescript?: string | null; moduleSystem?: 'commonjs' | 'esm' | 'unknown'; styleNodeProtocol?: boolean; typesNode?: number | null; effectiveNode?: string | null };
  note?: string;
  proposal?: string;
}
export interface CatalogueLookalike { name: string; file: string; source: string; why?: string; ctx?: CatalogueCase['ctx'] }
export interface CaseFile {
  schema: string;
  recipeId: string;
  title: string;
  class: 'SAFE' | 'REVIEW' | 'DETECT';
  status: 'NEW' | 'AMEND' | 'EXTEND' | 'EXISTS';
  priority: string;
  verification: string;
  outputFloor: string;
  cases: CatalogueCase[];
  lookalikes?: CatalogueLookalike[];
}

const dir = path.resolve(import.meta.dirname, 'catalogue', 'cases');

export function loadCaseFile(recipeId: string): CaseFile {
  return JSON.parse(readFileSync(path.join(dir, recipeId + '.json'), 'utf8')) as CaseFile;
}

export function allCaseFiles(): CaseFile[] {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as CaseFile);
}

/** Translate the case-file ctx (a plain string for moduleSystem) into the function-valued RecipeContext. */
export function toRecipeContext(ctx: CatalogueCase['ctx']): RecipeContext | undefined {
  if (!ctx) return undefined;
  const ms = ctx.moduleSystem;
  return {
    target: ctx.target ?? 24,
    effectiveNode: ctx.effectiveNode ?? null,
    typescript: ctx.typescript ?? null,
    typesNode: ctx.typesNode ?? null,
    // T36: the config recipes read the approved pin and the stage; the code recipes ignore them.
    ...(ctx.pin !== undefined ? { pin: ctx.pin } : {}),
    ...(ctx.stage !== undefined ? { stage: ctx.stage } : {}),
    ...(ms ? { moduleSystem: () => ms } : {}),
    ...(ctx.styleNodeProtocol !== undefined ? { styleNodeProtocol: ctx.styleNodeProtocol } : {}),
  };
}
