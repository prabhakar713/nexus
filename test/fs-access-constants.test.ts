import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { RECIPES } from '../src/recipes/index.js';

// T24: every call also checks idempotency, edits only inside the reported lines, bytes outside the edit, and re-parse (test/recipe-harness.ts).
const runOnText = harness('nexus.fs-access-constants');

const recipe = RECIPES.find((r) => r.id === 'nexus.fs-access-constants');

describe('fs access constants', () => {
  it('is a low-risk recipe for Node 24', () => {
    expect(recipe).toMatchObject({ appliesTo: 24, risk: 'low', bankingSensitive: false });
  });
  it('rewrites a default import', () => {
    const r = runOnText('a.ts', "import fs from 'fs';\nfs.F_OK;\n");
    expect(r.text).toBe("import fs from 'fs';\nfs.constants.F_OK;\n");
    expect(r.edits).toBe(1);
  });
  it('rewrites a namespace import from node:fs', () => {
    expect(runOnText('a.ts', "import * as fs from 'node:fs';\nfs.R_OK;\n").text).toBe("import * as fs from 'node:fs';\nfs.constants.R_OK;\n");
  });
  it('rewrites CommonJS require of fs and node:fs', () => {
    expect(runOnText('a.js', "const fs = require('fs');\nfs.W_OK;\n").text).toContain('fs.constants.W_OK');
    expect(runOnText('a.js', "const fs = require('node:fs');\nfs.X_OK;\n").text).toContain('fs.constants.X_OK');
  });
  it('rewrites a direct require call', () => {
    expect(runOnText('a.js', "const m = require('fs').F_OK;\n").text).toBe("const m = require('fs').constants.F_OK;\n");
  });
  it('NEGATIVE: a named import is not rewritten', () => {
    const src = "import { F_OK, R_OK } from 'fs';\nF_OK; R_OK;\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a destructured require is not rewritten', () => {
    const src = "const { W_OK } = require('fs');\nW_OK;\n";
    expect(runOnText('a.js', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a local object named fs is untouched', () => {
    const src = "const fs = { F_OK: 0 };\nfs.F_OK;\n";
    expect(runOnText('a.ts', src)).toEqual({ text: src, edits: 0 });
  });
  it('NEGATIVE: a different module named fs is untouched', () => {
    const src = "import fs from './fs';\nfs.F_OK;\n";
    expect(runOnText('a.ts', src).text).toBe(src);
  });
  it('is idempotent', () => {
    const once = runOnText('a.ts', "import fs from 'fs';\nfs.F_OK;\n").text;
    const twice = runOnText('a.ts', once);
    expect(twice.text).toBe(once);
    expect(twice.edits).toBe(0);
  });
  it('preserves formatting outside the target', () => {
    const src = "import fs from 'fs';\n\n\t// keep   this\nconst   z = fs.F_OK;\n";
    const r = runOnText('a.ts', src);
    const a = src.split('\n');
    const b = r.text.split('\n');
    expect(b.slice(0, 3)).toEqual(a.slice(0, 3));
    expect(b[3]).toBe('const   z = fs.constants.F_OK;');
  });
});
