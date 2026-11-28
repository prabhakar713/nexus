import { describe, it, expect } from 'vitest';
import { CONFIG_RECIPES } from '../src/recipes/config/index.js';
import { loadCaseFile, toRecipeContext } from './catalogue-cases.js';
import { expectConfigLookalikeUntouched, runConfigRecipe } from './config-recipe-harness.js';

/**
 * T36 corpus test: every case and every lookalike of the eight nexus.cfg.* case files (test/catalogue/cases) is run through the real recipe
 * and the shared config harness (idempotency, edits inside reported lines, bytes outside the edit, re-parse, determinism).
 * `rewrite` must produce `output` with the stated number of edits; `unchanged` and `review` must leave the text byte-identical;
 * every `sites` entry must appear (confidence, and reason when the case names one).
 */
describe('T36: the nexus.cfg.* case files, run in full', () => {
  it('there are eight config recipes and eight case files', () => {
    expect(CONFIG_RECIPES.map((r) => r.id).sort()).toEqual([
      'nexus.cfg.container-node-tag', 'nexus.cfg.engines-node', 'nexus.cfg.exact-pin-files', 'nexus.cfg.exports-folder-mapping',
      'nexus.cfg.github-setup-node', 'nexus.cfg.node-flags', 'nexus.cfg.node-flags-hygiene', 'nexus.cfg.node-version-file',
    ]);
  });
  for (const recipe of CONFIG_RECIPES) {
    const spec = loadCaseFile(recipe.id);
    describe(recipe.id, () => {
      it('the case file belongs to the recipe', () => expect(spec.recipeId).toBe(recipe.id));
      for (const c of spec.cases) {
        it(c.name, () => {
          const r = runConfigRecipe(recipe, c.file, c.input, { ctx: toRecipeContext(c.ctx) });
          if (c.kind === 'rewrite') {
            expect(r.text).toBe(c.output);
            if (c.edits !== undefined) expect(r.edits).toBe(c.edits);
          } else {
            expect(r.text).toBe(c.input);
            expect(r.edits).toBe(0);
          }
          for (const want of c.sites ?? []) {
            expect(r.sites.some((s) => s.confidence === want.confidence && (!want.reason || s.reason === want.reason)), `expected a ${want.confidence} site${want.reason ? ' ' + want.reason : ''}`).toBe(true);
          }
        });
      }
      for (const l of spec.lookalikes ?? []) {
        it(`lookalike: ${l.name}`, () => expectConfigLookalikeUntouched(recipe.id, l.file, l.source, toRecipeContext(l.ctx)));
      }
    });
  }
});
