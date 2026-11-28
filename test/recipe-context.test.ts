import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRecipeContext } from '../src/core/recipe-context.js';
import { applyOutputFloor, meetsFloor, defineRecipe } from '../src/core/recipe.js';
import { SiteBuilder } from '../src/core/edit.js';
import { runRecipe } from './recipe-harness.js';
import { makeDir } from './helpers.js';

describe('output floor (T33)', () => {
  it('compares by major when only a major is known, in full when an exact version is known', () => {
    expect(meetsFloor('18.0.0', '18.20.0')).toBe(true); // 18.x: the minor is unknown, the major decides
    expect(meetsFloor('16.0.0', '18.20.0')).toBe(false);
    expect(meetsFloor('18.19.1', '18.20.0')).toBe(false);
    expect(meetsFloor('18.20.0', '18.20.0')).toBe(true);
    expect(meetsFloor('20.5.0', '18.20.0')).toBe(true);
  });
  it('an unknown runtime is not downgraded; an unreadable one fails closed', () => {
    expect(meetsFloor(null, '18.20.0')).toBe(true);
    expect(meetsFloor(undefined, '18.20.0')).toBe(true);
    expect(meetsFloor('lts/*', '18.20.0')).toBe(false);
    expect(meetsFloor('14.0.0', undefined)).toBe(true);
  });
  const META = { id: 'floor.recipe', description: 't', appliesTo: 0, risk: 'low' as const, bankingSensitive: false, outputFloor: '18.20.0' };
  const analyse = (sf: { getFullText(): string }) => { const b = new SiteBuilder(sf.getFullText()); b.safe('x', [{ start: 0, end: 5, text: 'let  ' }]); return b.sites; };
  it('turns a SAFE site into a REVIEW site with no edit when the runtime is below the floor, and leaves it when it is not', () => {
    const r = defineRecipe(META, analyse);
    const low = runRecipe(r, 'a.js', 'const a = 1;\n', { ctx: { effectiveNode: '16.0.0' } });
    expect(low.edits).toBe(0);
    expect(low.sites.map((s) => [s.confidence, s.reason])).toEqual([['REVIEW', 'output-floor-not-met']]);
    expect(low.text).toBe('const a = 1;\n');
    const ok = runRecipe(r, 'a.js', 'const a = 1;\n', { ctx: { effectiveNode: '20.0.0' }, checkIdempotent: false });
    expect(ok.edits).toBe(1);
    expect(runRecipe(r, 'a.js', 'const a = 1;\n', { checkIdempotent: false }).edits).toBe(1); // no context: not downgraded
  });
  it('drops a cleanup site together with its rewrite', () => {
    const sites = [
      { confidence: 'SAFE' as const, reason: 'a', startLine: 1, endLine: 1, edits: [{ start: 0, end: 1, text: 'x' }] },
      { confidence: 'SAFE' as const, reason: 'cleanup', startLine: 2, endLine: 2, edits: [{ start: 3, end: 4, text: '' }], cleanup: true },
    ];
    const out = applyOutputFloor({ outputFloor: '24.0.0' }, sites, { effectiveNode: '22.0.0' });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ confidence: 'REVIEW', reason: 'output-floor-not-met', edits: [] });
  });
});

describe('buildRecipeContext (T33)', () => {
  it('reads TypeScript, @types/node, the declared Node major and the module system from the project, and nothing else', async () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'x', type: 'module', engines: { node: '>=16' }, devDependencies: { typescript: '^5.2.2', '@types/node': '^18.19.0' } }),
      'legacy/package.json': JSON.stringify({ name: 'legacy', type: 'commonjs' }),
      'src/a.js': 'export {};\n',
    });
    mkdirSync(path.join(dir, 'legacy'), { recursive: true });
    writeFileSync(path.join(dir, 'legacy', 'b.js'), 'module.exports = 1;\n');
    const ctx = await buildRecipeContext(dir);
    expect(ctx.typescript).toBe('5.2.2');
    expect(ctx.typesNode).toBe(18);
    expect(ctx.effectiveNode).toBe('16.0.0');
    expect(ctx.target).toBe(24);
    expect(ctx.moduleSystem?.('/src/a.js')).toBe('esm');
    expect(ctx.moduleSystem?.('legacy/b.js')).toBe('commonjs');
    expect(ctx.moduleSystem?.('src/x.cjs')).toBe('commonjs');
    expect(ctx.moduleSystem?.('src/x.mjs')).toBe('esm');
  });
  it('an explicit effective runtime wins, and a project that declares nothing gives null', async () => {
    const dir = makeDir({ 'package.json': JSON.stringify({ name: 'x' }) });
    expect((await buildRecipeContext(dir)).effectiveNode).toBeNull();
    expect((await buildRecipeContext(dir, { effectiveNode: '20' })).effectiveNode).toBe('20.0.0');
  });
});
