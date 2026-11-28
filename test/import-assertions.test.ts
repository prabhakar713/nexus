import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { RECIPES } from '../src/recipes/index.js';

// T24: every call also checks idempotency, edits only inside the reported lines, bytes outside the edit, and re-parse (test/recipe-harness.ts).
const runOnText = harness('nexus.import-assertions-to-attributes');

const recipe = RECIPES.find((r) => r.id === 'nexus.import-assertions-to-attributes');

describe('import assertions to attributes', () => {
  it('is a low-risk recipe for Node 22', () => {
    expect(recipe).toMatchObject({ appliesTo: 22, risk: 'low', bankingSensitive: false });
  });
  it('rewrites a static import', () => {
    const r = runOnText('a.ts', "import d from './d.json' assert { type: 'json' };\n");
    expect(r.edits).toBe(1);
    expect(r.text).toBe("import d from './d.json' with { type: 'json' };\n");
  });
  it('rewrites export-from', () => {
    const r = runOnText('a.ts', "export { d } from './d.json' assert { type: 'json' };\n");
    expect(r.text).toBe("export { d } from './d.json' with { type: 'json' };\n");
  });
  it('rewrites a dynamic import option', () => {
    const r = runOnText('a.ts', "const x = import('./d.json', { assert: { type: 'json' } });\n");
    expect(r.text).toBe("const x = import('./d.json', { with: { type: 'json' } });\n");
  });
  it('namespace and require are not this recipe: a plain import without assert is unchanged', () => {
    const src = "import d from './d.json';\nconst fs = require('fs');\n";
    expect(runOnText('a.js', src).text).toBe(src);
  });
  it('NEGATIVE: already using with is unchanged', () => {
    const src = "import d from './d.json' with { type: 'json' };\nconst x = import('./d.json', { with: { type: 'json' } });\n";
    const r = runOnText('a.ts', src);
    expect(r.text).toBe(src);
    expect(r.edits).toBe(0);
  });
  it('NEGATIVE: the word assert in a string or comment is unchanged', () => {
    const src = "const s = \"assert { type: 'json' }\";\n// import d from './d.json' assert { type: 'json' }\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a local binding named assert is unchanged', () => {
    const src = "import assert from 'node:assert';\nassert.ok(true);\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('is idempotent', () => {
    const once = runOnText('a.ts', "import d from './d.json' assert { type: 'json' };\n").text;
    const twice = runOnText('a.ts', once);
    expect(twice.text).toBe(once);
    expect(twice.edits).toBe(0);
  });
  it('preserves formatting outside the keyword', () => {
    const src = "import d from './d.json' assert { type: 'json' };\n\n\t// keep   this\nconst   z =   1;\n";
    const r = runOnText('a.ts', src);
    const a = src.split('\n');
    const b = r.text.split('\n');
    expect(b.length).toBe(a.length);
    expect(b[0]).toBe("import d from './d.json' with { type: 'json' };");
    expect(b.slice(1)).toEqual(a.slice(1));
  });
});
