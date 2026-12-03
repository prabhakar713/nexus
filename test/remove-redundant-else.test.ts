import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { removeRedundantElseRecipe } from '../src/recipes/remove-redundant-else.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts') {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('T91: remove-redundant-else', () => {
  it('lifts else block statements when if block ends with return', () => {
    const code = [
      'function check(x: number) {',
      '  if (x < 0) {',
      '    return -1;',
      '  } else {',
      '    const doubled = x * 2;',
      '    return doubled;',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(removeRedundantElseRecipe, code);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('SAFE');
    expect(after).toBe([
      'function check(x: number) {',
      '  if (x < 0) {',
      '    return -1;',
      '  }',
      '  const doubled = x * 2;',
      '  return doubled;',
      '}',
    ].join('\n'));
  });

  it('lifts else block when if block ends with throw, break, or continue', () => {
    const code = [
      'function processItems(items: string[]) {',
      '  for (const item of items) {',
      '    if (!item) {',
      '      continue;',
      '    } else {',
      '      console.log(item);',
      '    }',
      '  }',
      '  if (items.length === 0) {',
      '    throw new Error("empty");',
      '  } else {',
      '    return items[0];',
      '  }',
      '}',
    ].join('\n');

    const { after, sites } = applyRecipe(removeRedundantElseRecipe, code);
    expect(sites).toHaveLength(2);
    expect(after).toContain('    if (!item) {\n      continue;\n    }\n    console.log(item);');
    expect(after).toContain('  if (items.length === 0) {\n    throw new Error("empty");\n  }\n  return items[0];');
  });

  it('preserves else if chains and skips when else declares a colliding binding', () => {
    const elseIfCode = [
      'function classify(x: number) {',
      '  if (x < 0) {',
      '    return "neg";',
      '  } else if (x === 0) {',
      '    return "zero";',
      '  } else {',
      '    return "pos";',
      '  }',
      '}',
    ].join('\n');

    // else-if itself is preserved; only the final else after the terminating `else if` can be lifted
    const res1 = applyRecipe(removeRedundantElseRecipe, elseIfCode);
    expect(res1.after).not.toContain('if (x < 0) {\n    return "neg";\n  }\n  if (x === 0)');

    const collisionCode = [
      'function collide(flag: boolean) {',
      '  const value = 1;',
      '  if (flag) {',
      '    return value;',
      '  } else {',
      '    const value = 2;',
      '    return value;',
      '  }',
      '}',
    ].join('\n');

    const res2 = applyRecipe(removeRedundantElseRecipe, collisionCode);
    expect(res2.sites).toHaveLength(0);
    expect(res2.after).toBe(collisionCode);
  });

  it('resolves via OPT_IN_RECIPES by id', () => {
    const resolved = resolveRecipes(['nexus.remove-redundant-else']);
    expect(resolved.code.map((r) => r.id)).toContain('nexus.remove-redundant-else');
  });
});
