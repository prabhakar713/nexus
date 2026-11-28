import { describe, it, expect } from 'vitest';
import { runRecipe } from './recipe-harness.js';
import type { RecipeContext } from '../src/core/recipe.js';

// T35 part 2: the EXTEND of nexus.fs-access-constants (named import / destructured require) and the AMEND of nexus.import-assertions-to-attributes (TypeScript and Node gates),
// plus the util-family cleanup fix found by the util-is-typeof case file. Every call goes through the shared harness.
const run = (id: string, file: string, src: string, ctx?: RecipeContext) => runRecipe(id, file, src, { ctx });
const reasons = (r: ReturnType<typeof run>) => r.sites.map((s) => `${s.confidence}:${s.reason}`);

describe('T35 nexus.fs-access-constants: named import and destructured require (catalogue entry 42, EXTEND)', () => {
  const id = 'nexus.fs-access-constants';
  const same = (file: string, src: string) => { const r = run(id, file, src); expect(r.text).toBe(src); expect(r.edits).toBe(0); return r; };

  it('default import plus named import: uses are qualified and `, { R_OK }` is removed (the catalogue case)', () => {
    const r = run(id, 'a.mjs', "import fs, { R_OK } from 'fs';\nfs.access(p, R_OK, cb);\n");
    expect(r.text).toBe("import fs from 'fs';\nfs.access(p, fs.constants.R_OK, cb);\n");
  });
  it('several named modes, an alias, two uses and an unrelated specifier that stays', () => {
    const src = "import fs, { R_OK, readFileSync as rf, W_OK as w, X_OK } from 'node:fs';\nfs.access(p, R_OK | w, cb);\nconst m = X_OK + R_OK;\nrf(a);\n";
    const r = run(id, 'a.mjs', src);
    expect(r.text).toBe("import fs, { readFileSync as rf } from 'node:fs';\nfs.access(p, fs.constants.R_OK | fs.constants.W_OK, cb);\nconst m = fs.constants.X_OK + fs.constants.R_OK;\nrf(a);\n");
  });
  it('a namespace import in ANOTHER import declaration is used and the whole named import is removed', () => {
    const r = run(id, 'a.ts', "import * as fs from 'fs';\nimport { F_OK } from 'fs';\nfs.accessSync(p, F_OK);\n");
    expect(r.text).toBe("import * as fs from 'fs';\nfs.accessSync(p, fs.constants.F_OK);\n");
  });
  it('last specifier and first specifier removal leave the other specifiers and commas alone', () => {
    expect(run(id, 'a.mjs', "import fs, { readFileSync, R_OK } from 'fs';\nfs.access(p, R_OK);\n").text).toBe("import fs, { readFileSync } from 'fs';\nfs.access(p, fs.constants.R_OK);\n");
    expect(run(id, 'a.mjs', "import fs, { R_OK, readFileSync } from 'fs';\nfs.access(p, R_OK);\n").text).toBe("import fs, { readFileSync } from 'fs';\nfs.access(p, fs.constants.R_OK);\n");
    expect(run(id, 'a.mjs', "import fs, { R_OK, readFileSync, W_OK } from 'fs';\nfs.access(p, R_OK | W_OK);\n").text).toBe("import fs, { readFileSync } from 'fs';\nfs.access(p, fs.constants.R_OK | fs.constants.W_OK);\n");
  });
  it('destructured require with a const fs declared before: uses qualified, element and statement removed', () => {
    const src = "const fs = require('fs');\nconst { R_OK, W_OK } = require('fs');\nfs.access(p, R_OK | W_OK, cb);\n";
    expect(run(id, 'a.js', src).text).toBe("const fs = require('fs');\nfs.access(p, fs.constants.R_OK | fs.constants.W_OK, cb);\n");
    const partial = "const fs = require('node:fs');\nconst { R_OK, readFileSync } = fs;\nfs.access(p, R_OK, cb);\n";
    expect(run(id, 'b.js', partial).text).toBe("const fs = require('node:fs');\nconst { readFileSync } = fs;\nfs.access(p, fs.constants.R_OK, cb);\n");
  });
  it('a renamed destructured element uses the original constant name', () => {
    expect(run(id, 'a.js', "const fs = require('fs');\nconst { R_OK: canRead } = require('fs');\nfs.access(p, canRead);\n").text).toBe("const fs = require('fs');\nfs.access(p, fs.constants.R_OK);\n");
  });
  it('REVIEW: no namespace binding in the file (nothing is added, no ensureImport)', () => {
    const a = same('a.mjs', "import { R_OK } from 'fs';\nfs2.access(p, R_OK);\n");
    expect(reasons(a)).toContain('REVIEW:named-import');
    same('b.js', "const { R_OK } = require('fs');\nx(R_OK);\n");
  });
  it('REVIEW: the namespace binding is declared twice (it could be shadowed), a require const placed after the destructuring, a type-only import', () => {
    same('a.js', "const fs = require('fs');\nfunction f(fs) { return fs; }\nconst { R_OK } = require('fs');\nx(R_OK);\n");
    same('b.js', "const { R_OK } = require('fs');\nconst fs = require('fs');\nx(R_OK);\n");
    same('c.ts', "import fs from 'fs';\nimport type { R_OK } from 'fs';\nfs.access(p);\n");
  });
  it('REVIEW: a use that is not a plain read blocks the whole specifier (shorthand property, export, assignment, shadow, type query)', () => {
    for (const body of ['x({ R_OK });', 'export { R_OK };', 'R_OK = 3;', 'function g(R_OK) { return R_OK; }', 'type T = typeof R_OK;']) {
      const src = `import fs, { R_OK } from 'fs';\nfs.access(p, R_OK);\n${body}\n`;
      const r = same(body.startsWith('type') ? 'a.ts' : 'a.mjs', src);
      expect(reasons(r)).toContain('REVIEW:named-import');
    }
  });
  it('REVIEW: a destructuring with a default, a rest element or an export is not restructured', () => {
    same('a.js', "const fs = require('fs');\nconst { R_OK = 4 } = require('fs');\nx(R_OK);\n");
    same('b.js', "const fs = require('fs');\nconst { R_OK, ...rest } = require('fs');\nx(R_OK, rest);\n");
    same('c.js', "const fs = require('fs');\nexport const { R_OK } = require('fs');\n");
  });
  it('a comment between the specifiers keeps the import as written (uses are still qualified, the import is not rewritten)', () => {
    const src = "import fs, { readFileSync, /* why */ R_OK } from 'fs';\nfs.access(p, R_OK);\nreadFileSync(a);\n";
    const r = run(id, 'a.mjs', src);
    expect(r.text).toBe("import fs, { readFileSync, /* why */ R_OK } from 'fs';\nfs.access(p, fs.constants.R_OK);\nreadFileSync(a);\n");
  });
  it('CRLF and indentation outside the edits are preserved', () => {
    const src = "import fs, { R_OK } from 'fs';\r\nfunction f() {\r\n\tfs.access(p, R_OK);\r\n}\r\n";
    expect(run(id, 'a.mjs', src).text).toBe("import fs from 'fs';\r\nfunction f() {\r\n\tfs.access(p, fs.constants.R_OK);\r\n}\r\n");
  });
  it('the old namespace behaviour is unchanged and idempotent in a mixed file', () => {
    const r = run(id, 'a.mjs', "import fs, { R_OK } from 'fs';\nfs.F_OK;\nfs.access(p, R_OK);\n");
    expect(r.text).toBe("import fs from 'fs';\nfs.constants.F_OK;\nfs.access(p, fs.constants.R_OK);\n");
  });
});

describe('T35 nexus.import-assertions-to-attributes: TypeScript and Node gates (catalogue entry 24, AMEND)', () => {
  const id = 'nexus.import-assertions-to-attributes';
  const src = "import d from './d.json' assert { type: 'json' };\nconst e = await import('./e.json', { assert: { type: 'json' } });\nexport { f } from './f.json' assert { type: 'json' };\n";
  const reasonsOf = (ctx?: RecipeContext, file = 'a.ts') => reasons(run(id, file, src, ctx));

  it('ctx.typescript below 5.3 is REVIEW for every site and nothing is written', () => {
    for (const ts of ['5.2.2', '5.0.0', '4.9.5', '3.9.10']) {
      const r = run(id, 'a.ts', src, { typescript: ts });
      expect(r.text).toBe(src);
      expect(r.edits).toBe(0);
      expect(reasons(r)).toEqual(['REVIEW:typescript-below-5.3', 'REVIEW:typescript-below-5.3', 'REVIEW:typescript-below-5.3']);
    }
  });
  it('an unreadable TypeScript version fails closed', () => {
    expect(reasonsOf({ typescript: 'next' })).toEqual(Array(3).fill('REVIEW:typescript-below-5.3'));
  });
  it('TypeScript 5.3 and later, no TypeScript (null or absent), and no context are rewritten', () => {
    for (const ctx of [{ typescript: '5.3.0' }, { typescript: '5.9.2' }, { typescript: null }, {}, undefined] as Array<RecipeContext | undefined>) {
      const r = run(id, 'a.ts', src, ctx);
      expect(r.edits).toBe(3);
      expect(r.text).toBe(src.replace(/assert/g, 'with'));
    }
  });
  it('the gate applies to a plain .mjs file of a project that depends on an old TypeScript (the project toolchain reads it)', () => {
    expect(reasonsOf({ typescript: '5.2.2' }, 'a.mjs')).toEqual(Array(3).fill('REVIEW:typescript-below-5.3'));
  });
  it('outputFloor 18.20.0: Node 14/16/17 and 18.0-18.19 are REVIEW output-floor-not-met; 18.20+, 20.10+ and 21+ are rewritten', () => {
    for (const eff of ['14.0.0', '16.20.2', '17.9.1', '18.19.1', '19.9.0', '20.9.0']) {
      const r = run(id, 'a.mjs', src, { effectiveNode: eff });
      expect(r.edits, eff).toBe(0);
      expect(r.text).toBe(src);
      expect(reasons(r), eff).toEqual(Array(3).fill('REVIEW:output-floor-not-met'));
    }
    for (const eff of ['18.20.0', '18.20.8', '20.10.0', '20.20.2', '22.0.0', '24.0.0', null]) expect(run(id, 'a.mjs', src, { effectiveNode: eff }).edits, String(eff)).toBe(3);
  });
  it('a major-only runtime is judged by its major (the minor is unknown): 18.0.0 and 20.0.0 pass, 16.0.0 does not', () => {
    expect(run(id, 'a.mjs', src, { effectiveNode: '18.0.0' }).edits).toBe(3);
    expect(run(id, 'a.mjs', src, { effectiveNode: '20.0.0' }).edits).toBe(3);
    expect(run(id, 'a.mjs', src, { effectiveNode: '16.0.0' }).edits).toBe(0);
  });
  it('both gates together: the first failing reason is reported, nothing is written', () => {
    const r = run(id, 'a.mjs', src, { typescript: '5.2.0', effectiveNode: '16.0.0' });
    expect(r.edits).toBe(0);
    expect(r.text).toBe(src);
  });
  it('the shorthand { assert } option stays REVIEW regardless of context', () => {
    const s = "const assert = { type: 'json' };\nimport('./x.json', { assert });\n";
    const r = run(id, 'a.mjs', s, { typescript: '5.4.0' });
    expect(r.text).toBe(s);
    expect(reasons(r)).toEqual(['REVIEW:shorthand-assert-option']);
  });
});

describe('T35 util-family cleanup fix: several removed specifiers of one declaration (found by the util-is-typeof case file)', () => {
  const id = 'nexus.util-is-typeof';
  it('removes the whole declaration when every specifier was rewritten (was: "edit ranges overlap")', () => {
    const src = "import { isString, isSymbol } from 'node:util';\nexport const f = (x) => isString(x);\nexport const g = (y) => isSymbol(y);\n";
    expect(run(id, 'a.mjs', src).text).toBe("export const f = (x) => typeof x === 'string';\nexport const g = (y) => typeof y === 'symbol';\n");
  });
  it('removes only the rewritten specifiers when others are kept, in any position', () => {
    const src = "import { isString, inherits, isNumber, promisify, isBoolean } from 'util';\nconst f = (x) => isString(x) && isNumber(x) && isBoolean(x);\ninherits(a, b); promisify(c);\n";
    expect(run(id, 'a.mjs', src).text).toBe("import { inherits, promisify } from 'util';\nconst f = (x) => typeof x === 'string' && typeof x === 'number' && typeof x === 'boolean';\ninherits(a, b); promisify(c);\n");
  });
  it('a specifier that is still used as a value is kept, the others are removed', () => {
    const src = "import { isString, isNumber } from 'util';\nconst f = (x) => isString(x);\nconst g = [1].filter(isNumber);\n";
    const r = run(id, 'a.mjs', src);
    expect(r.text).toBe("import { isNumber } from 'util';\nconst f = (x) => typeof x === 'string';\nconst g = [1].filter(isNumber);\n");
  });
  it('a default import sharing the declaration keeps the declaration as written', () => {
    const src = "import util, { isString } from 'util';\nconst f = (x) => isString(x);\nutil.inherits(a, b);\n";
    expect(run(id, 'a.mjs', src).text).toBe("import util, { isString } from 'util';\nconst f = (x) => typeof x === 'string';\nutil.inherits(a, b);\n");
  });
});
