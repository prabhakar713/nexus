import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import { addParseIntRadixRecipe } from '../src/recipes/add-parse-int-radix.js';
import { resolveRecipes } from '../src/recipes/all.js';

function applyText(code: string, file = '/src/a.ts'): { after: string; sites: ReturnType<typeof addParseIntRadixRecipe.analyse> } {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = addParseIntRadixRecipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  const after = applyEdits(code, safe);
  return { after, sites };
}

describe('Phase 1D: nexus.add-parse-int-radix (from openrewrite/rewrite)', () => {
  it('rewrites 1-arg global parseInt(x) to parseInt(x, 10) and is idempotent', () => {
    const before = 'const n = parseInt(input);\nconst m = parseInt("ff", 16);\n';
    const { after, sites } = applyText(before);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.confidence).toBe('SAFE');
    expect(after).toBe('const n = parseInt(input, 10);\nconst m = parseInt("ff", 16);\n');

    const second = applyText(after);
    expect(second.after).toBe(after);
    expect(second.sites).toHaveLength(0);
  });

  it('leaves local shadowed parseInt and member calls untouched', () => {
    const shadowed = [
      'function parseInt(s: string) { return 0; }',
      'const a = parseInt("10");',
      'const b = obj.parseInt("10");',
      'const c = Number.parseInt("10");',
    ].join('\n');
    const { after, sites } = applyText(shadowed);
    expect(after).toBe(shadowed);
    expect(sites.every((s) => s.confidence !== 'SAFE')).toBe(true);
  });

  it('preserves CRLF line endings and registers in OPT_IN_RECIPES', () => {
    const before = 'const a = 1;\r\nconst b = parseInt(raw);\r\n';
    const { after } = applyText(before);
    expect(after).toBe('const a = 1;\r\nconst b = parseInt(raw, 10);\r\n');
    expect(resolveRecipes(['nexus.add-parse-int-radix']).code[0]?.id).toBe('nexus.add-parse-int-radix');
  });
});
