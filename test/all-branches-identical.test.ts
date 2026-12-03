import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { allBranchesIdenticalRecipe } from '../src/recipes/all-branches-identical.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts') {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('T92: all-branches-identical', () => {
  it('collapses 2-branch if/else with identical bodies and pure condition', () => {
    const code = [
      'function run(flag: boolean) {',
      '  if (flag) {',
      '    return 42;',
      '  } else {',
      '    return 42;',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(allBranchesIdenticalRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toBe([
      'function run(flag: boolean) {',
      '  return 42;',
      '}',
    ].join('\n'));
  });

  it('collapses 3-branch if / else if / else chain when all branches are identical', () => {
    const code = [
      'function pick(a: number, b: number) {',
      '  if (a > 0) {',
      '    log("same");',
      '    return 1;',
      '  } else if (b > 0) {',
      '    log("same");',
      '    return 1;',
      '  } else {',
      '    log("same");',
      '    return 1;',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(allBranchesIdenticalRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toBe([
      'function pick(a: number, b: number) {',
      '  log("same");',
      '  return 1;',
      '}',
    ].join('\n'));
  });

  it('ignores if/else if without a final else branch', () => {
    const code = [
      'function partial(a: boolean) {',
      '  if (a) {',
      '    return 1;',
      '  } else if (!a) {',
      '    return 1;',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(allBranchesIdenticalRecipe, code);
    expect(sites).toHaveLength(0);
    expect(after).toBe(code);
  });

  it('emits REVIEW (no SAFE edit) when a condition may have side effects', () => {
    const code = [
      'function check(fn: () => boolean) {',
      '  if (fn()) {',
      '    return "ok";',
      '  } else {',
      '    return "ok";',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(allBranchesIdenticalRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('REVIEW');
    expect(sites[0]?.edits).toHaveLength(0);
    expect(after).toBe(code);
  });

  it('preserves block scoping when body declares const/let', () => {
    const code = [
      'function scoped(flag: boolean) {',
      '  const x = 1;',
      '  if (flag) {',
      '    const x = 2;',
      '    use(x);',
      '  } else {',
      '    const x = 2;',
      '    use(x);',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(allBranchesIdenticalRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toContain('  {\n    const x = 2;\n    use(x);\n  }');
  });

  it('resolves via OPT_IN_RECIPES by id', () => {
    const resolved = resolveRecipes(['nexus.all-branches-identical']);
    expect(resolved.code.map((r) => r.id)).toContain('nexus.all-branches-identical');
  });
});
