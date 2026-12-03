import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { mergeCollapsibleIfRecipe } from '../src/recipes/merge-collapsible-if.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts') {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('T93: merge-collapsible-if', () => {
  it('merges nested if statements without else clauses into &&', () => {
    const code = [
      'function run(a: boolean, b: boolean) {',
      '  if (a) {',
      '    if (b) {',
      '      doWork();',
      '    }',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(mergeCollapsibleIfRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toBe([
      'function run(a: boolean, b: boolean) {',
      '  if (a && b) {',
      '    doWork();',
      '  }',
      '}',
    ].join('\n'));
  });

  it('parenthesizes lower-precedence conditions when combining with &&', () => {
    const code = [
      'function check(a: boolean, b: boolean, c: boolean) {',
      '  if (a || b) {',
      '    if (c) {',
      '      return 1;',
      '    }',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(mergeCollapsibleIfRecipe, code);
    expect(sites).toHaveLength(1);
    expect(after).toContain('if ((a || b) && c)');
  });

  it('skips when outer or inner if has an else clause or outer has extra statements', () => {
    const withElse = [
      'function test(a: boolean, b: boolean) {',
      '  if (a) {',
      '    if (b) {',
      '      doWork();',
      '    } else {',
      '      skip();',
      '    }',
      '  }',
      '}',
    ].join('\n');

    expect(applyRecipe(mergeCollapsibleIfRecipe, withElse).sites).toHaveLength(0);

    const extraStmt = [
      'function test2(a: boolean, b: boolean) {',
      '  if (a) {',
      '    log();',
      '    if (b) {',
      '      doWork();',
      '    }',
      '  }',
      '}',
    ].join('\n');

    expect(applyRecipe(mergeCollapsibleIfRecipe, extraStmt).sites).toHaveLength(0);
  });

  it('resolves via OPT_IN_RECIPES by id', () => {
    const resolved = resolveRecipes(['nexus.merge-collapsible-if']);
    expect(resolved.code.map((r) => r.id)).toContain('nexus.merge-collapsible-if');
  });
});
