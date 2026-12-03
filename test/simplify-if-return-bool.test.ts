import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { simplifyIfReturnBoolRecipe } from '../src/recipes/simplify-if-return-bool.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts') {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('T94: simplify-if-return-bool', () => {
  it('simplifies if/else returning true and false with a boolean comparison', () => {
    const code = [
      'function isPositive(x: number): boolean {',
      '  if (x > 0) {',
      '    return true;',
      '  } else {',
      '    return false;',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(simplifyIfReturnBoolRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toBe([
      'function isPositive(x: number): boolean {',
      '  return x > 0;',
      '}',
    ].join('\n'));
  });

  it('simplifies sequential if return true; return false; using Boolean() for non-boolean expressions', () => {
    const code = [
      'function hasValue(v: string | undefined): boolean {',
      '  if (v) {',
      '    return true;',
      '  }',
      '  return false;',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(simplifyIfReturnBoolRecipe, code);
    expect(sites).toHaveLength(1);
    expect(after).toBe([
      'function hasValue(v: string | undefined): boolean {',
      '  return Boolean(v);',
      '}',
    ].join('\n'));
  });

  it('simplifies inverted case returning false then true', () => {
    const code = [
      'function isEmpty(items: unknown[]): boolean {',
      '  if (items.length > 0) {',
      '    return false;',
      '  }',
      '  return true;',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(simplifyIfReturnBoolRecipe, code);
    expect(sites).toHaveLength(1);
    expect(after).toBe([
      'function isEmpty(items: unknown[]): boolean {',
      '  return !(items.length > 0);',
      '}',
    ].join('\n'));
  });

  it('ignores non-opposite returns', () => {
    const code = [
      'function alwaysTrue(x: boolean): boolean {',
      '  if (x) {',
      '    return true;',
      '  }',
      '  return true;',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(simplifyIfReturnBoolRecipe, code);
    expect(sites).toHaveLength(0);
    expect(after).toBe(code);
  });

  it('resolves via OPT_IN_RECIPES by id', () => {
    const resolved = resolveRecipes(['nexus.simplify-if-return-bool']);
    expect(resolved.code.map((r) => r.id)).toContain('nexus.simplify-if-return-bool');
  });
});
