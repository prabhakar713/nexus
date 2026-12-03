import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { modernizeOctalLiteralsRecipe } from '../src/recipes/modernize-octal-literals.js';
import { modernizeOctalEscapeSequencesRecipe } from '../src/recipes/modernize-octal-escape-sequences.js';
import { exportAssignmentToExportDefaultRecipe } from '../src/recipes/export-assignment-to-export-default.js';
import { findAsyncCallbacksInSyncArrayMethods } from '../src/detect/async-array-callback.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts'): { after: string; sites: ReturnType<Recipe['analyse']> } {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('Phase 2: OpenRewrite rewrite-javascript ESM/strict-mode/async migration', () => {
  it('T59: modernizes legacy octal literals (0777 -> 0o777) and leaves 0/0x/0b/0o/strings untouched', () => {
    const before = 'const mode = 0755;\nconst zero = 0;\nconst hex = 0x10;\nconst modern = 0o644;\nconst s = "0777";\n';
    const { after, sites } = applyRecipe(modernizeOctalLiteralsRecipe, before);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.confidence).toBe('SAFE');
    expect(after).toBe('const mode = 0o755;\nconst zero = 0;\nconst hex = 0x10;\nconst modern = 0o644;\nconst s = "0777";\n');
    expect(applyRecipe(modernizeOctalLiteralsRecipe, after).after).toBe(after);
  });

  it('T60: modernizes octal escape sequences in strings and preserves \\0 and \\\\1', () => {
    const before = "const a = '\\123';\nconst b = '\\0';\nconst c = '\\\\123';\nconst d = '\\x53';\n";
    const { after, sites } = applyRecipe(modernizeOctalEscapeSequencesRecipe, before);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.confidence).toBe('SAFE');
    expect(after).toBe("const a = '\\x53';\nconst b = '\\0';\nconst c = '\\\\123';\nconst d = '\\x53';\n");
    expect(applyRecipe(modernizeOctalEscapeSequencesRecipe, after).after).toBe(after);
  });

  it('T61: converts TypeScript export = to export default and is idempotent', () => {
    const before = 'const api = { ok: true };\r\nexport = api;\r\n';
    const { after, sites } = applyRecipe(exportAssignmentToExportDefaultRecipe, before);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.confidence).toBe('SAFE');
    expect(after).toBe('const api = { ok: true };\r\nexport default api;\r\n');
    expect(applyRecipe(exportAssignmentToExportDefaultRecipe, after).after).toBe(after);
  });

  it('registers all three Phase 2 recipes in OPT_IN_RECIPES', () => {
    const resolved = resolveRecipes([
      'nexus.modernize-octal-literals',
      'nexus.modernize-octal-escape-sequences',
      'nexus.export-assignment-to-export-default',
    ]);
    expect(resolved.config).toEqual([]);
    expect(resolved.code).toHaveLength(3);
  });

  it('T62: detects async callbacks passed to sync Array methods', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/async-arr.ts',
      [
        'const r1 = [1, 2].filter(async (x) => x > 1);',
        'items.forEach(async function (item) { await save(item); });',
        'const r2 = [1, 2].map(async (x) => x + 1);',
        'const r3 = [1, 2].filter((x) => x > 1);',
      ].join('\n'),
      { overwrite: true },
    );
    const hits = findAsyncCallbacksInSyncArrayMethods(sf);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.method).toBe('filter');
    expect(hits[0]!.confidence).toBe('REVIEW');
    expect(hits[1]!.method).toBe('forEach');
    expect(hits[1]!.confidence).toBe('UNPROVEN');
  });
});
