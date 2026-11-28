import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { RECIPES } from '../src/recipes/index.js';

// T24: every call also checks idempotency, edits only inside the reported lines, bytes outside the edit, and re-parse (test/recipe-harness.ts).
const runOnText = harness('nexus.util-extend');

const recipe = RECIPES.find((r) => r.id === 'nexus.util-extend');

describe('util._extend', () => {
  it('is a low-risk recipe for Node 22 and names the limit', () => {
    expect(recipe).toMatchObject({ appliesTo: 22, risk: 'low', bankingSensitive: false });
    expect(recipe?.description).toMatch(/DEP0060/);
    expect(recipe?.description).toMatch(/Object\.assign/);
    expect(recipe?.description.toLowerCase()).toMatch(/non-object/);
  });
  it('rewrites a default import when the second argument is an object literal', () => {
    const r = runOnText('a.ts', "import util from 'util';\nutil._extend(a, { x: 1 });\n");
    expect(r.text).toBe("import util from 'util';\nObject.assign(a, { x: 1 });\n");
    expect(r.edits).toBe(1);
  });
  it('rewrites a namespace import and node:util', () => {
    expect(runOnText('a.ts', "import * as util from 'node:util';\nutil._extend(a, { x: 1 });\n").text).toContain('Object.assign(a, { x: 1 })');
  });
  it('rewrites CommonJS require', () => {
    expect(runOnText('a.js', "const util = require('util');\nutil._extend(a, { x: 1 });\n").text).toContain('Object.assign(a, { x: 1 })');
  });
  it('rewrites a named import and drops the unused specifier', () => {
    const r = runOnText('a.ts', "import { _extend } from 'util';\n_extend(a, { x: 1 });\n");
    expect(r.text).toBe("Object.assign(a, { x: 1 });\n");
  });
  it('REGRESSION (util-extend-v2): an object literal with several properties is NOT rewritten, because _extend copies keys in reverse order', () => {
    const src = "import util from 'util';\nutil._extend(opts, { a: 1, b: 2, c: 3 });\n";
    const r = runOnText('a.ts', src);
    expect(r).toEqual({ text: src, edits: 0 });
  });
  it('the reverse-order fact the restriction rests on holds on this Node (executed here, not copied)', async () => {
    const util = (await import('node:util')) as unknown as { _extend?: (a: object, b: object) => object };
    if (typeof util._extend !== 'function') return; // removed on a newer Node: nothing to compare
    const viaExtend = util._extend({}, { x: 1, y: 2, z: 3 });
    const viaAssign = Object.assign({}, { x: 1, y: 2, z: 3 });
    expect(Object.keys(viaAssign)).toEqual(['x', 'y', 'z']);
    expect(Object.keys(viaExtend)).toEqual(['z', 'y', 'x']); // reverse order: this is why several properties are not SAFE
    expect(Object.keys(util._extend({}, { x: 1 }))).toEqual(Object.keys(Object.assign({}, { x: 1 }))); // one property is identical
  });
  it('rewrites one plain property in each accepted form: name, string key, numeric key, shorthand', () => {
    const src = "import util from 'util';\nutil._extend(a, { x: 1 });\nutil._extend(a, { 'x-y': 1 });\nutil._extend(a, { 7: 1 });\nutil._extend(a, { x });\n";
    const r = runOnText('a.ts', src);
    expect(r.edits).toBe(4);
    expect(r.text).not.toContain('_extend');
  });
  it('NEGATIVE: an empty literal, a spread, a computed key, a getter, a method and __proto__ stay unchanged', () => {
    for (const lit of ['{}', '{ ...s }', '{ [k]: 1 }', '{ get x() { return 1; } }', '{ x() {} }', '{ __proto__: p }', '{ "__proto__": p }', '{ a: 1, ...s }']) {
      const src = `import util from 'util';\nutil._extend(a, ${lit});\n`;
      expect(runOnText('a.ts', src), lit).toEqual({ text: src, edits: 0 });
    }
  });
  it('NEGATIVE: a variable second argument is unchanged', () => {
    const src = "import util from 'util';\nutil._extend(a, extra);\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a non-object second argument is unchanged', () => {
    const src = "import util from 'util';\nutil._extend(a, 'nope');\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('NEGATIVE: the wrong number of arguments is unchanged', () => {
    const src = "import util from 'util';\nutil._extend(a);\nutil._extend(a, { x: 1 }, extra);\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('NEGATIVE: a local util is unchanged', () => {
    const src = "const util = { _extend: (a: object, b: object) => a };\nutil._extend(a, { x: 1 });\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a different module and a destructured require are unchanged', () => {
    const other = "import util from './util';\nutil._extend(a, { x: 1 });\n";
    expect(runOnText('a.ts', other).text).toBe(other);
    const dest = "const { _extend } = require('util');\n_extend(a, { x: 1 });\n";
    expect(runOnText('a.js', dest)).toEqual({ text: dest, edits: 0 });
  });
  it('is idempotent', () => {
    const once = runOnText('a.ts', "import util from 'util';\nutil._extend(a, { x: 1 });\n").text;
    const twice = runOnText('a.ts', once);
    expect(twice.text).toBe(once);
    expect(twice.edits).toBe(0);
  });
  it('preserves formatting outside the callee', () => {
    const src = "import util from 'util';\n\n\t// keep   this\nconst   z =   1;\nutil._extend( a, { x: 1 } );\n";
    const r = runOnText('a.ts', src);
    const a = src.split('\n');
    const b = r.text.split('\n');
    expect(b.slice(0, 4)).toEqual(a.slice(0, 4));
    expect(b[4]).toBe('Object.assign( a, { x: 1 } );');
  });
});

// HC-03 (audit): the replacement writes the global `Object`; a file with its own `Object` must stay unchanged.
describe('a file that declares its own Object (HC-03)', () => {
  const U = "const util = require('util');\n";
  const run = harness('nexus.util-extend');
  it('parameter, const and class named Object: unchanged', () => {
    for (const body of [
      'function f(Object, t) { return util._extend(t, { a: 1 }); }\n',
      'const Object = { assign: () => 1 };\nutil._extend({}, { a: 1 });\n',
      'class Object {}\nutil._extend({}, { a: 1 });\n',
      'try { go(); } catch (Object) { util._extend({}, { a: 1 }); }\n',
    ]) expect(run('a.js', U + body).text).toBe(U + body);
  });
  it('a named import call in such a file is unchanged', () => {
    const s = "import { _extend } from 'util';\nfunction f(Object, t) { return _extend(t, { a: 1 }); }\n";
    expect(run('a.ts', s).text).toBe(s);
  });
  it('a file with no such declaration is still rewritten', () => {
    expect(run('a.js', U + 'util._extend(t, { a: 1 });\n').text).toContain('Object.assign(t, { a: 1 })');
  });
});
