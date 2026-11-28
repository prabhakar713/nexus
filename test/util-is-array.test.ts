import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';

// T24: every call also checks idempotency, edits only inside the reported lines, bytes outside the edit, and re-parse (test/recipe-harness.ts).
const runOnText = harness('nexus.util-is-array');

describe('util.isArray -> Array.isArray', () => {
  it('ESM default import', () => {
    const r = runOnText('a.ts', "import util from 'util';\nif (util.isArray(x)) { y(); }\n");
    expect(r.text).toBe("import util from 'util';\nif (Array.isArray(x)) { y(); }\n");
    expect(r.edits).toBe(1);
  });
  it('namespace import with node: prefix', () => {
    expect(runOnText('a.ts', "import * as u from 'node:util';\nconst a = u.isArray(v);\n").text).toContain('Array.isArray(v)');
  });
  it('CommonJS require in a plain .js file', () => {
    expect(runOnText('a.js', "const util = require('util');\nmodule.exports = (v) => util.isArray(v);\n").text).toContain('Array.isArray(v)');
  });
  it('named import: replaces call and drops the unused specifier/import', () => {
    const r = runOnText('a.ts', "import { isArray } from 'util';\nexport const f = (v: unknown) => isArray(v);\n");
    expect(r.text).toBe("export const f = (v: unknown) => Array.isArray(v);\n");
  });
  it('named import with other specifiers keeps them', () => {
    const r = runOnText('a.ts', "import { isArray, inspect } from 'util';\nisArray(v); inspect(v);\n");
    expect(r.text).toBe("import { inspect } from 'util';\nArray.isArray(v); inspect(v);\n");
  });
  it('NEGATIVE: a local object named util is not changed (the original textual recipe got this wrong)', () => {
    const src = "const util = { isArray: (x: unknown) => !!x };\nutil.isArray(1);\n";
    const r = runOnText('a.ts', src);
    expect(r.text).toBe(src); expect(r.edits).toBe(0);
  });
  it('NEGATIVE: a different module called util is not changed', () => {
    const src = "import util from './my-util';\nutil.isArray(1);\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('is idempotent', () => {
    const once = runOnText('a.ts', "import util from 'util';\nutil.isArray(a);\n").text;
    const twice = runOnText('a.ts', once);
    expect(twice.text).toBe(once); expect(twice.edits).toBe(0);
  });
  it('preserves formatting: only the target token changes', () => {
    const src = "import util from 'util';\n\n\t// keep   this comment\nconst   z =   1;   \nif (util.isArray( a ))\t{ go( ); }\n";
    const r = runOnText('a.ts', src);
    const a = src.split('\n'), b = r.text.split('\n');
    expect(b.length).toBe(a.length);
    const changed = a.map((l, i) => (l !== b[i] ? i : -1)).filter((i) => i >= 0);
    expect(changed).toEqual([4]);
    expect(b[4]).toBe("if (Array.isArray( a ))\t{ go( ); }");
  });
});

// HC-03 (audit): the rewrite writes the global `Array`; a file with its own `Array` must stay unchanged.
describe('a file that declares its own Array (HC-03)', () => {
  const U = "const util = require('util');\n";
  const SHADOWED: Array<[string, string]> = [
    ['parameter', 'function f(Array, v) { return util.isArray(v); }\n'],
    ['const', "const Array = { isArray: () => 'x' };\nconst r = util.isArray(1);\n"],
    ['destructured parameter', 'function f({ Array }, v) { return util.isArray(v); }\n'],
    ['catch variable', 'try { go(); } catch (Array) { util.isArray(Array); }\n'],
    ['function declaration', 'function Array() {}\nutil.isArray(1);\n'],
    ['class declaration', 'class Array {}\nutil.isArray(1);\n'],
  ];
  for (const [what, body] of SHADOWED) {
    it(`${what}: unchanged`, () => {
      expect(runOnText('a.js', U + body).text).toBe(U + body);
    });
  }
  it('an import of another module named Array: unchanged', () => {
    const s = "import util from 'util';\nimport Array from './array.js';\nutil.isArray(1);\n";
    expect(runOnText('a.ts', s).text).toBe(s);
  });
  it('a named import call in such a file is also unchanged', () => {
    const s = "import { isArray } from 'util';\nfunction f(Array, v) { return isArray(v); }\n";
    expect(runOnText('a.ts', s).text).toBe(s);
  });
  it('a file with no such declaration is still rewritten, and behaves like the original', () => {
    const s = U + 'function f(v) { return util.isArray(v); }\n';
    expect(runOnText('a.js', s).text).toContain('Array.isArray(v)');
  });
  it('the hazard is real: with a parameter named Array the rewrite gives another answer (executed here)', () => {
    const a = new Function('util', 'function f(Array, v) { return util.isArray(v); }\nreturn f({ isArray: () => "x" }, [1]);')({ isArray: Array.isArray });
    const b = new Function('function f(Array, v) { return Array.isArray(v); }\nreturn f({ isArray: () => "x" }, [1]);')();
    expect(a).toBe(true);
    expect(b).toBe('x');
  });
});
