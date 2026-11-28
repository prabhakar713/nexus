import { describe, it, expect } from 'vitest';
import { getRecipe } from '../src/recipes/index.js';
import { T34_RECIPES } from '../src/recipes/t34-index.js';
import { loadCaseFile, toRecipeContext } from './catalogue-cases.js';
import { expectLookalikeUntouched, runRecipe } from './recipe-harness.js';
import { LOOKALIKES_T34 } from './t34-lookalikes.js';

/**
 * T34 corpus: EVERY case and lookalike of the six case files (test/catalogue/cases/<id>.json) runs through the shared harness
 * (idempotency, edits inside reported lines, bytes outside the edit, re-parse, determinism), with the case ctx translated by toRecipeContext.
 * A case file may carry a correction recorded in test/catalogue/CASE-CORRECTIONS.md.
 */
describe('T34 recipes are registered and described', () => {
  it('six recipes, each with a description that says what is NOT rewritten', () => {
    expect(T34_RECIPES.map((r) => r.id).sort()).toEqual(['nexus.buffer-ctor-literal', 'nexus.create-require-from-path', 'nexus.dirent-path', 'nexus.dns-lookup-numeric-family', 'nexus.fs-truncate-fd', 'nexus.util-is-types']);
    for (const r of T34_RECIPES) {
      expect(getRecipe(r.id)).toBe(r);
      expect(r.description, r.id).toMatch(/not|never|REVIEW/i);
      expect(r.affects?.length, r.id).toBeGreaterThan(0);
    }
  });
  it('output floors', () => {
    const floor = (id: string) => getRecipe(id).outputFloor;
    expect(floor('nexus.dirent-path')).toBe('18.20.0');
    expect(floor('nexus.create-require-from-path')).toBe('12.2.0');
    expect(floor('nexus.util-is-types')).toBe('10.0.0');
  });
});

for (const recipe of T34_RECIPES) {
  const file = loadCaseFile(recipe.id);
  describe(`${recipe.id} case file`, () => {
    for (const c of file.cases) {
      it(`${c.kind}: ${c.name}`, () => {
        const r = runRecipe(recipe, c.file, c.input, { ctx: toRecipeContext(c.ctx) });
        if (c.kind === 'rewrite') {
          expect(r.text).toBe(c.output);
          if (c.edits !== undefined) expect(r.edits).toBe(c.edits);
        } else {
          expect(r.text).toBe(c.input);
          expect(r.edits).toBe(0);
          expect(r.sites.filter((s) => s.confidence === 'SAFE')).toEqual([]);
        }
        for (const want of c.sites ?? []) {
          const hit = r.sites.some((s) => s.confidence === want.confidence && (want.reason === undefined || s.reason === want.reason));
          expect(hit, `expected a ${want.confidence} site${want.reason ? ' ' + want.reason : ''}; got ${JSON.stringify(r.sites.map((s) => [s.confidence, s.reason]))}`).toBe(true);
        }
      });
    }
    for (const l of file.lookalikes ?? []) {
      it(`case-file lookalike: ${l.name}`, () => expectLookalikeUntouched(recipe.id, l.file, l.source, toRecipeContext(l.ctx)));
    }
    for (const l of LOOKALIKES_T34[recipe.id] ?? []) {
      it(`t34 lookalike: ${l.name}`, () => expectLookalikeUntouched(recipe.id, l.file, l.source));
    }
    it('has at least three lookalikes in the T34 record', () => expect((LOOKALIKES_T34[recipe.id] ?? []).length).toBeGreaterThanOrEqual(3));
  });
}
