import { expect } from 'vitest';
import { applyEdits, lineStarts, verifyOutsideRanges, type Site } from '../src/core/edit.js';
import { verifyConfigReparse } from '../src/core/config-verify.js';
import { countRewrites, safeEdits, type RecipeContext } from '../src/core/recipe.js';
import { CONFIG_RECIPES, getConfigRecipe, type ConfigRecipe } from '../src/recipes/config/index.js';
import { CONFIG_LOOKALIKES } from './t36-lookalikes.js';

/**
 * Shared harness for every CONFIG recipe (T36), the analogue of test/recipe-harness.ts. Running a recipe through it checks, on EVERY call:
 *  - REVIEW and UNPROVEN sites carry no edit; every edit lies inside the line range its site reports;
 *  - bytes outside the edited ranges are identical (verifyOutsideRanges), edits do not overlap;
 *  - the result still parses as its kind (JSON, YAML, Dockerfile instructions, version lines: verifyConfigReparse);
 *  - the recipe is idempotent (a second run changes nothing) and deterministic (a second analysis is identical);
 *  - a byte-order mark and the line endings survive (the BOM is stripped before analysis and restored after, as the runner does).
 */
export interface ConfigHarnessRun { text: string; edits: number; sites: Site[] }

const BOM = '\uFEFF';
type Subject = string | ConfigRecipe;
const recipeOf = (s: Subject): ConfigRecipe => (typeof s === 'string' ? getConfigRecipe(s) : s);

function once(subject: Subject, file: string, input: string, ctx?: RecipeContext): { out: string; body: string; edits: number; sites: Site[]; all: ReturnType<typeof safeEdits> } {
  const body = input.startsWith(BOM) ? input.slice(1) : input;
  const sites = recipeOf(subject).analyse({ path: file, text: body }, ctx);
  const all = safeEdits(sites);
  const outBody = all.length > 0 ? applyEdits(body, all) : body;
  return { out: (input.startsWith(BOM) ? BOM : '') + outBody, body, edits: countRewrites(sites), sites, all };
}

export function runConfigRecipe(subject: Subject, file: string, input: string, opts: { checkIdempotent?: boolean; ctx?: RecipeContext } = {}): ConfigHarnessRun {
  const id = recipeOf(subject).id;
  const a = once(subject, file, input, opts.ctx);
  const starts = lineStarts(a.body);
  const last = starts.length;
  for (const s of a.sites) {
    if (s.confidence !== 'SAFE') expect(s.edits, `${id}: a ${s.confidence} site must not carry edits`).toEqual([]);
    expect(s.startLine >= 1 && s.endLine >= s.startLine && s.endLine <= last, `${id}: site lines ${s.startLine}-${s.endLine} are out of range`).toBe(true);
    expect(typeof s.reason === 'string' && s.reason.length > 0 && s.reason.length < 80, `${id}: a site needs a short machine reason`).toBe(true);
    for (const e of s.edits) {
      const lo = starts[s.startLine - 1]!;
      const hi = s.endLine < last ? starts[s.endLine]! : a.body.length;
      expect(e.start >= lo && e.end <= hi, `${id}: an edit lies outside the lines (${s.startLine}-${s.endLine}) its site reports`).toBe(true);
    }
  }
  const outBody = a.out.startsWith(BOM) ? a.out.slice(1) : a.out;
  expect(verifyOutsideRanges(a.body, outBody, a.all), `${id}: bytes changed outside the edited ranges`).toBeNull();
  expect(verifyConfigReparse(file, a.body, outBody), `${id}: the result no longer parses as its kind`).toBeNull();
  const b = once(subject, file, input, opts.ctx);
  expect(JSON.stringify(b.sites), `${id}: two analyses of the same text differ`).toBe(JSON.stringify(a.sites));
  if (opts.checkIdempotent !== false) {
    const again = once(subject, file, a.out, opts.ctx);
    expect(again.edits, `${id}: a second run made more edits (not idempotent)`).toBe(0);
    expect(again.out, `${id}: a second run changed the text (not idempotent)`).toBe(a.out);
  }
  return { text: a.out, edits: a.edits, sites: a.sites };
}

/** `const run = configHarness('nexus.cfg.x')` then `run('.nvmrc', '18\n')` returns { text, edits, sites }. */
export function configHarness(id: string, ctx?: RecipeContext): (file: string, text: string) => ConfigHarnessRun {
  return (file, text) => runConfigRecipe(id, file, text, { ctx });
}

/** A lookalike must not be rewritten: no SAFE site, text identical. REVIEW sites are allowed. */
export function expectConfigLookalikeUntouched(id: string, file: string, input: string, ctx?: RecipeContext): void {
  const r = runConfigRecipe(id, file, input, { ctx });
  expect(r.sites.filter((s) => s.confidence === 'SAFE'), `${id}: a lookalike was treated as the real thing`).toEqual([]);
  expect(r.text).toBe(input);
  expect(r.edits).toBe(0);
}

export { CONFIG_LOOKALIKES, CONFIG_RECIPES };
