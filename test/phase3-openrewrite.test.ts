import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { captureNodeRuntime } from '../src/core/node-runtime.js';
import { MethodMatcher } from '../src/detect/method-matcher.js';
import { preferOptionalChainRecipe } from '../src/recipes/prefer-optional-chain.js';
import { useObjectPropertyShorthandRecipe } from '../src/recipes/use-object-property-shorthand.js';

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts'): { after: string; sites: ReturnType<Recipe['analyse']> } {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('Phase 3: NodeRuntime, MethodMatcher, prefer-optional-chain, object-shorthand', () => {
  it('T63: captures NodeRuntime metadata cleanly', () => {
    const rt = captureNodeRuntime({ packageManager: 'npm', packageManagerVersion: '10.9.0' });
    expect(rt.kind).toBe('org.openrewrite.javascript.marker.NodeRuntime');
    expect(rt.nodeVersion).toBe(process.version);
    expect(rt.os).toBe(process.platform);
    expect(rt.cpu).toBe(process.arch);
    expect(rt.packageManager).toBe('npm');
    expect(rt.packageManagerVersion).toBe('10.9.0');
  });

  it('T64: MethodMatcher matches exact, wildcard, and *..* method patterns', () => {
    const exact = new MethodMatcher('util isArray(..)') ;
    expect(exact.matches({ declaringType: 'util', name: 'isArray', parameterTypes: ['any'] })).toBe(true);
    expect(exact.matches({ declaringType: 'fs', name: 'isArray', parameterTypes: ['any'] })).toBe(false);

    const anyPkg = new MethodMatcher('*..* parseInt(string)');
    expect(anyPkg.matches({ declaringType: 'global', name: 'parseInt', parameterTypes: ['string'] })).toBe(true);
    expect(anyPkg.matches({ declaringType: 'global', name: 'parseInt', parameterTypes: ['string', 'number'] })).toBe(false);
  });

  it('T65: converts ternary undefined checks to optional chaining and leaves null/other ternaries alone', () => {
    const before = [
      'const a = foo ? foo.bar : undefined;',
      'const b = obj ? obj.run(1) : undefined;',
      'const c = arr ? arr[0] : undefined;',
      'const d = foo ? foo.bar : null;',
      'const e = foo ? other.bar : undefined;',
    ].join('\n');
    const { after, sites } = applyRecipe(preferOptionalChainRecipe, before);
    expect(sites).toHaveLength(3);
    expect(after).toBe([
      'const a = foo?.bar;',
      'const b = obj?.run(1);',
      'const c = arr?.[0];',
      'const d = foo ? foo.bar : null;',
      'const e = foo ? other.bar : undefined;',
    ].join('\n'));
    expect(applyRecipe(preferOptionalChainRecipe, after).after).toBe(after);
  });

  it('T66: simplifies object literal and destructuring property shorthand', () => {
    const before = [
      'const obj = { x: x, y: y, z: w };',
      'const { a: a, b: renamed } = source;',
    ].join('\n');
    const { after, sites } = applyRecipe(useObjectPropertyShorthandRecipe, before);
    expect(sites).toHaveLength(3);
    expect(after).toBe([
      'const obj = { x, y, z: w };',
      'const { a, b: renamed } = source;',
    ].join('\n'));
    expect(applyRecipe(useObjectPropertyShorthandRecipe, after).after).toBe(after);
  });

  it('registers both Phase 3 recipes in OPT_IN_RECIPES', () => {
    const resolved = resolveRecipes([
      'nexus.prefer-optional-chain',
      'nexus.use-object-property-shorthand',
    ]);
    expect(resolved.config).toEqual([]);
    expect(resolved.code).toHaveLength(2);
  });
});
