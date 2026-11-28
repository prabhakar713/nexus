import { describe, it, expect } from 'vitest';
import { RECIPES } from '../src/recipes/index.js';
import { defineRecipe } from '../src/core/recipe.js';
import { SiteBuilder } from '../src/core/edit.js';
import { LOOKALIKES, expectLookalikeUntouched, runRecipe } from './recipe-harness.js';

describe('shared recipe harness (T24)', () => {
  it('every recipe has at least three lookalike cases, and no entry names a recipe that does not exist', () => {
    for (const r of RECIPES) expect((LOOKALIKES[r.id] ?? []).length, `${r.id} needs lookalike cases in test/recipe-harness.ts`).toBeGreaterThanOrEqual(3);
    const ids = new Set(RECIPES.map((r) => r.id));
    for (const id of Object.keys(LOOKALIKES)) expect(ids.has(id), id).toBe(true);
  });
  for (const r of RECIPES) {
    for (const c of LOOKALIKES[r.id] ?? []) {
      it(`${r.id}: shadowed lookalike is untouched (${c.name})`, () => expectLookalikeUntouched(r.id, c.file, c.source));
    }
  }
  it('every recipe is idempotent and deterministic on a mixed real-and-lookalike file', () => {
    const mixed = [
      "import util from 'util';\nimport fs from 'fs';\nimport { SlowBuffer } from 'buffer';\n",
      'util.isArray(a); util._extend(a, { x: 1 }); fs.F_OK; new SlowBuffer(2);\n',
      'function f(util) { return util.isArray(1); }\n',
    ].join('');
    for (const r of RECIPES) runRecipe(r.id, 'mixed.js', mixed);
  });

  // The harness must itself catch bad recipes; otherwise a green run proves nothing.
  describe('the harness rejects a bad recipe', () => {
    const META = { id: 'bad.recipe', description: 'test', appliesTo: 0, risk: 'low' as const, bankingSensitive: false };
    const run = (analyse: Parameters<typeof defineRecipe>[1]) => () => runRecipe(defineRecipe(META, analyse), 'a.js', 'const a = 1;\nconst b = 2;\n');
    const sitesOf = (sf: { getFullText(): string }, make: (b: SiteBuilder) => void) => { const b = new SiteBuilder(sf.getFullText()); make(b); return b.sites; };

    it('a site whose edit is outside its reported lines', () => {
      expect(run((sf) => sitesOf(sf, (b) => { const s = b.safe('x', [{ start: 0, end: 5, text: 'var a' }]); s.startLine = 2; s.endLine = 2; }))).toThrow(/outside the lines/);
    });
    it('a recipe that makes a syntax error', () => {
      expect(run((sf) => sitesOf(sf, (b) => { b.safe('x', [{ start: 0, end: 5, text: ')((' }]); }))).toThrow(/syntax/);
    });
    it('a recipe that is not idempotent', () => {
      expect(run((sf) => sitesOf(sf, (b) => { b.safe('x', [{ start: 0, end: 0, text: '// again\n' }]); }))).toThrow(/not idempotent/);
    });
    it('a REVIEW site that carries an edit', () => {
      expect(run(() => [{ confidence: 'REVIEW' as const, reason: 'x', startLine: 1, endLine: 1, edits: [{ start: 0, end: 1, text: 'x' }] }])).toThrow(/must not carry edits/);
    });
    it('a recipe whose result depends on something other than the text (not deterministic)', () => {
      let n = 0;
      expect(run((sf) => sitesOf(sf, (b) => { b.safe('x' + n++, [{ start: 0, end: 5, text: 'const' }]); }))).toThrow(/differ/);
    });
  });
});
