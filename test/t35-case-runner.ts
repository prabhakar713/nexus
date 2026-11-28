import { describe, it, expect } from 'vitest';
import { expectLookalikeUntouched, runRecipe } from './recipe-harness.js';
import { loadCaseFile, toRecipeContext, type CatalogueCase } from './catalogue-cases.js';

/**
 * T35: run every case and every lookalike of one catalogue case file through the shared harness (idempotency, edits inside reported lines,
 * bytes outside the edit, re-parse, determinism) and compare with the case file. `registeredId` is the recipe id in RECIPES when the case file
 * id differs (util-extend-v2 -> nexus.util-extend). `overrides` replaces the expectation of a case the engine PROVES wrong; each override must be
 * recorded in test/catalogue/CASE-CORRECTIONS.md.
 */
export interface CaseOverride { kind?: CatalogueCase['kind']; output?: string; edits?: number; sites?: CatalogueCase['sites']; note: string }

export function runCaseFile(caseFileId: string, registeredId: string = caseFileId, overrides: Record<string, CaseOverride> = {}): void {
  const cf = loadCaseFile(caseFileId);
  describe(`T35 case file ${caseFileId} -> ${registeredId}`, () => {
    for (const raw of cf.cases) {
      const o = overrides[raw.name];
      const c: CatalogueCase = { ...raw, ...(o ? { ...(o.kind ? { kind: o.kind } : {}), ...(o.output !== undefined ? { output: o.output } : {}), ...(o.edits !== undefined ? { edits: o.edits } : {}), ...(o.sites ? { sites: o.sites } : {}) } : {}) };
      it(`${c.kind}: ${c.name}`, () => {
        const ctx = toRecipeContext(c.ctx);
        const r = runRecipe(registeredId, c.file, c.input, { ctx });
        if (c.kind === 'rewrite') {
          expect(r.text).toBe(c.output);
          if (c.edits !== undefined) expect(r.edits).toBe(c.edits);
          else expect(r.edits).toBeGreaterThan(0);
        } else {
          expect(r.text, 'a non-rewrite case must leave the text byte-identical').toBe(c.input);
          expect(r.sites.filter((s) => s.confidence === 'SAFE' && !s.cleanup)).toEqual([]);
          expect(r.edits).toBe(0);
        }
        for (const want of c.sites ?? []) {
          const hit = r.sites.some((s) => s.confidence === want.confidence && (want.reason === undefined || s.reason === want.reason));
          expect(hit, `expected a ${want.confidence} site${want.reason ? ` with reason ${want.reason}` : ''}; got ${JSON.stringify(r.sites.map((s) => [s.confidence, s.reason]))}`).toBe(true);
        }
      });
    }
    for (const l of cf.lookalikes ?? []) {
      it(`lookalike: ${l.name}`, () => expectLookalikeUntouched(registeredId, l.file, l.source, toRecipeContext(l.ctx)));
    }
  });
}
