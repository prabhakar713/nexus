import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { RECIPES } from '../src/recipes/index.js';

// T24: every call also checks idempotency, edits only inside the reported lines, bytes outside the edit, and re-parse (test/recipe-harness.ts).
const runOnText = harness('nexus.slowbuffer');

const recipe = RECIPES.find((r) => r.id === 'nexus.slowbuffer');

describe('SlowBuffer', () => {
  it('is a low-risk recipe for Node 24', () => {
    expect(recipe).toMatchObject({ appliesTo: 24, risk: 'low', bankingSensitive: false });
    expect(recipe?.description).toMatch(/allocUnsafeSlow/);
  });
  it('rewrites new SlowBuffer and SlowBuffer from a named import', () => {
    const r = runOnText('a.ts', "import { SlowBuffer } from 'buffer';\nconst a = new SlowBuffer(8);\nconst b = SlowBuffer(4);\n");
    expect(r.text).toBe('const a = Buffer.allocUnsafeSlow(8);\nconst b = Buffer.allocUnsafeSlow(4);\n');
    expect(r.edits).toBe(2);
  });
  it('rewrites node:buffer and keeps other specifiers', () => {
    const r = runOnText('a.ts', "import { SlowBuffer, constants } from 'node:buffer';\nnew SlowBuffer(1);\nconstants;\n");
    expect(r.text).toContain("import { constants } from 'node:buffer';");
    expect(r.text).toContain('Buffer.allocUnsafeSlow(1);');
    expect(r.text).not.toContain('SlowBuffer');
  });
  it('rewrites a namespace import', () => {
    const r = runOnText('a.ts', "import * as buffer from 'buffer';\nnew buffer.SlowBuffer(2);\n");
    expect(r.text).toBe("import * as buffer from 'buffer';\nBuffer.allocUnsafeSlow(2);\n");
  });
  it('rewrites CommonJS require', () => {
    const r = runOnText('a.js', "const buffer = require('node:buffer');\nbuffer.SlowBuffer(3);\n");
    expect(r.text).toBe("const buffer = require('node:buffer');\nBuffer.allocUnsafeSlow(3);\n");
  });
  it('NEGATIVE: a local SlowBuffer is unchanged', () => {
    const src = "function SlowBuffer(n: number) { return n; }\nnew SlowBuffer(4);\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a different module is unchanged', () => {
    const src = "import { SlowBuffer } from './buffer';\nnew SlowBuffer(4);\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('NEGATIVE: a file that declares its own Buffer is skipped', () => {
    const src = "function Buffer() { return 1; }\nimport { SlowBuffer } from 'buffer';\nnew SlowBuffer(4);\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
    const local = "const Buffer = { allocUnsafeSlow: (n: number) => n };\nimport { SlowBuffer } from 'buffer';\nSlowBuffer(4);\n";
    expect(runOnText('a.ts', local).text).toBe(local);
  });
  it('is idempotent', () => {
    const once = runOnText('a.ts', "import { SlowBuffer } from 'buffer';\nnew SlowBuffer(8);\n").text;
    const twice = runOnText('a.ts', once);
    expect(twice.text).toBe(once);
    expect(twice.edits).toBe(0);
  });
  it('preserves formatting outside the call', () => {
    const src = "import { SlowBuffer } from 'buffer';\n\n\t// keep   this\nconst   z =   1;\nconst a = new SlowBuffer( 8 );\n";
    const r = runOnText('a.ts', src);
    expect(r.text).toContain('\t// keep   this\nconst   z =   1;\n');
    expect(r.text).toContain('const a = Buffer.allocUnsafeSlow( 8 );');
    expect(r.text).not.toContain('SlowBuffer');
  });
});
