import { describe, it, expect } from 'vitest';
import type { RecipeContext } from '../src/core/recipe.js';
import { runRecipe, harness } from './recipe-harness.js';

/**
 * T34 recipe behaviour beyond the catalogue case files: TypeScript, CommonJS and ESM forms, CRLF and BOM, REVIEW shapes, gating by context.
 * Every call goes through the shared harness (idempotency, ranges, bytes outside the edit, re-parse, determinism).
 */
const crlf = (s: string) => s.replace(/\n/g, '\r\n');
const BOM = '\uFEFF';
const reasons = (id: string, file: string, src: string, ctx?: RecipeContext) => runRecipe(id, file, src, { ctx }).sites.map((s) => `${s.confidence}:${s.reason}`);

describe('nexus.util-is-types (T34)', () => {
  const run = harness('nexus.util-is-types');
  it('CommonJS require, ESM default and namespace imports, TypeScript import-equals', () => {
    expect(run('a.js', "const util = require('util');\nutil.isDate(a);\nutil.isRegExp(b);\n").text).toBe("const util = require('util');\nutil.types.isDate(a);\nutil.types.isRegExp(b);\n");
    expect(run('a.mjs', "import util from 'node:util';\nutil.isRegExp(a);\n").text).toBe("import util from 'node:util';\nutil.types.isRegExp(a);\n");
    expect(run('a.ts', "import * as util from 'util';\nconst ok: boolean = util.isDate(v);\n").text).toBe("import * as util from 'util';\nconst ok: boolean = util.types.isDate(v);\n");
    expect(run('a.ts', "import util = require('util');\nutil.isDate(v);\n").text).toBe("import util = require('util');\nutil.types.isDate(v);\n");
  });
  it('a const alias of the module is proven, a let alias is not', () => {
    expect(run('a.js', "const u = require('node:util');\nu.isDate(1);\n").text).toBe("const u = require('node:util');\nu.types.isDate(1);\n");
    const src = "const util = require('util');\nlet u = util;\nu.isDate(1);\n";
    expect(run('a.js', src).text).toBe(src);
  });
  it('named import, destructured require, direct require, element access, value use and extra arguments are REVIEW and unchanged', () => {
    for (const [file, src, reason] of [
      ['a.mjs', "import { isRegExp } from 'util';\nisRegExp(x);\n", 'named-import'],
      ['a.js', "const { isDate } = require('util');\nisDate(x);\n", 'destructured-require'],
      ['a.js', "require('util').isDate(x);\n", 'direct-require-call'],
      ['a.js', "const util = require('util');\nutil['isDate'](x);\n", 'element-access'],
      ['a.js', "const util = require('util');\nxs.filter(util.isDate);\n", 'not-a-call'],
      ['a.js', "const util = require('util');\nif (typeof util.isDate === 'function') go();\n", 'not-a-call'],
      ['a.js', "const util = require('util');\nutil.isDate(a, b);\nutil.isDate(...args);\nutil.isDate();\n", 'unexpected-arguments'],
      ['a.js', "const util = require('util');\nutil.isDate = () => true;\n", 'assignment-target'],
    ] as const) {
      const r = run(file, src);
      expect(r.text, src).toBe(src);
      expect(r.edits).toBe(0);
      expect(reasons('nexus.util-is-types', file, src).some((x) => x === `REVIEW:${reason}`), `${src} -> ${reason}`).toBe(true);
    }
  });
  it('mixed file: only the provable calls change', () => {
    const src = "const util = require('util');\nconst { isDate } = require('util');\nutil.isDate(a);\nisDate(b);\nutil.isRegExp(c, d);\n";
    expect(run('a.js', src).text).toBe("const util = require('util');\nconst { isDate } = require('util');\nutil.types.isDate(a);\nisDate(b);\nutil.isRegExp(c, d);\n");
  });
  it('a call split over lines and a trailing comment are kept', () => {
    expect(run('a.js', "const util = require('util');\nconst d = util\n  .isDate( // is it\n    x);\n").text).toBe("const util = require('util');\nconst d = util\n  .types.isDate( // is it\n    x);\n");
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf("const util = require('util');\nutil.isDate(a);\n");
    expect(run('a.js', src).text).toBe(BOM + crlf("const util = require('util');\nutil.types.isDate(a);\n"));
  });
  it('output floor: a project known to run below Node 10 is not rewritten (REVIEW output-floor-not-met); unknown is', () => {
    const src = "const util = require('util');\nutil.isDate(a);\n";
    expect(runRecipe('nexus.util-is-types', 'a.js', src, { ctx: { effectiveNode: '8.0.0' } }).sites.map((s) => s.reason)).toEqual(['output-floor-not-met']);
    expect(runRecipe('nexus.util-is-types', 'a.js', src, { ctx: { effectiveNode: '14.0.0' } }).edits).toBe(1);
    expect(runRecipe('nexus.util-is-types', 'a.js', src).edits).toBe(1);
  });
});

describe('nexus.dirent-path (T34)', () => {
  const run = harness('nexus.dirent-path');
  const FS = "const fs = require('fs');\n";
  it('CommonJS, ESM, fs.promises and named imports of readdir', () => {
    expect(run('a.js', FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) use(d.path);\n').text).toBe(FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) use(d.parentPath);\n');
    expect(run('a.mjs', "import { readdirSync } from 'node:fs';\nfor (const d of readdirSync(p, { withFileTypes: true, recursive: true })) use(d.path);\n").text).toContain('d.parentPath');
    expect(run('a.mjs', "import { readdir } from 'fs/promises';\nconst es = await readdir(p, { withFileTypes: true });\nfor (const e of es) use(e.path, e.name);\n").text).toContain('e.parentPath, e.name');
    expect(run('a.js', FS + 'async function f() { for (const d of await fs.promises.readdir(p, { withFileTypes: true })) use(d.path); }\n').text).toContain('d.parentPath');
    expect(run('a.js', FS + "for (const d of fs.readdirSync(p, { 'withFileTypes': true })) use(d.path);\n").text).toContain('d.parentPath');
  });
  it('callback parameters of forEach, map, filter, find and some, with function expressions and parentheses', () => {
    const src = FS + "const es = fs.readdirSync(p, { withFileTypes: true });\nes.forEach(function (e) { a(e.path); });\nes.map((e) => e.path);\nes.filter(e => e.isFile() && e.path);\n(await x, es).find((e) => e.path);\n";
    const out = run('a.js', src).text;
    expect(out).toContain('a(e.parentPath)');
    expect(out).toContain('es.map((e) => e.parentPath)');
    expect(out).toContain('e.isFile() && e.parentPath');
    expect(out).toContain('(await x, es).find((e) => e.path)'); // a comma expression is not a proven array
  });
  it('an existence probe is not rewritten; a value use of the same property still is', () => {
    const src = FS + 'fs.readdirSync(p, { withFileTypes: true }).map(function (entry) {\n  return { fullPath: entry.path ? path.join(entry.path, entry.name) : path.join(dir, entry.name), direntHasPath: entry.path !== undefined };\n});\n';
    const out = run('a.js', src).text;
    expect(out).toContain('entry.path ?');
    expect(out).toContain('entry.path !== undefined');
    expect(out).toContain('path.join(entry.parentPath, entry.name)');
    expect(reasons('nexus.dirent-path', 'a.js', src)).toContain('REVIEW:existence-probe');
  });
  it('an optional read and a TypeScript cast are rewritten', () => {
    const src = FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true }) as fs.Dirent[]) use(d?.path);\n';
    expect(run('a.ts', src).text).toBe(FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true }) as fs.Dirent[]) use(d?.parentPath);\n');
  });
  it('a write, a delete, element access and destructuring are REVIEW', () => {
    for (const [stmt, reason] of [
      ['d.path = x;', 'assignment-target'],
      ['delete d.path;', 'assignment-target'],
      ["use(d['path']);", 'element-access'],
      ['const { path } = d;', 'destructured-path'],
      ['const { name, path: p2 } = d;', 'destructured-path'],
      ['const { ...rest } = d;', 'destructured-path'],
    ] as const) {
      const src = FS + `for (const d of fs.readdirSync(p, { withFileTypes: true })) { ${stmt} }\n`;
      const r = run('a.js', src);
      expect(r.text, stmt).toBe(src);
      expect(reasons('nexus.dirent-path', 'a.js', src), stmt).toContain(`REVIEW:${reason}`);
    }
    const src = FS + 'for (const { path, name } of fs.readdirSync(p, { withFileTypes: true })) use(path, name);\n';
    expect(run('a.js', src).text).toBe(src);
    expect(reasons('nexus.dirent-path', 'a.js', src)).toContain('REVIEW:destructured-path');
  });
  it('a filter/sort chain and a reassigned receiver are REVIEW', () => {
    const chain = FS + "const es = fs.readdirSync(p, { withFileTypes: true });\nes.filter((e) => e.isFile()).map((e) => e.path);\nfor (const f of es.sort()) use(f.path);\n";
    expect(run('a.js', chain).text).toBe(chain);
    expect(reasons('nexus.dirent-path', 'a.js', chain)).toEqual(['REVIEW:dirent-via-chain', 'REVIEW:dirent-via-chain']);
    const re = FS + 'for (let d of fs.readdirSync(p, { withFileTypes: true })) { d = other(d); use(d.path); }\n';
    expect(run('a.js', re).text).toBe(re);
    expect(reasons('nexus.dirent-path', 'a.js', re)).toContain('REVIEW:receiver-reassigned');
  });
  it('options that are not a plain literal true are not proven', () => {
    for (const opts of ['{ withFileTypes }', '{ withFileTypes: flag }', '{ ...o, withFileTypes: true }', '{ [k]: true }', '{ withFileTypes: true, withFileTypes: false }', 'opts', '{ withFileTypes: 1 }']) {
      const src = FS + `for (const d of fs.readdirSync(p, ${opts})) use(d.path);\n`;
      expect(run('a.js', src).text, opts).toBe(src);
    }
  });
  it('a const array that something pushes into is not proven; a const the loop does not use is irrelevant', () => {
    const src = FS + "const es = fs.readdirSync(p, { withFileTypes: true });\nes.push({ path: 'x' });\nfor (const d of es) use(d.path);\n";
    expect(run('a.js', src).text).toBe(src);
    const src2 = FS + "let es = fs.readdirSync(p, { withFileTypes: true });\nfor (const d of es) use(d.path);\n";
    expect(run('a.js', src2).text).toBe(src2);
  });
  it('shadowed names: a local d in an inner scope and a callback parameter named like the loop variable', () => {
    const src = FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) { use(d.path); }\nfunction g(d) { return d.path; }\n';
    expect(run('a.js', src).text).toBe(FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) { use(d.parentPath); }\nfunction g(d) { return d.path; }\n');
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf(FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) {\n  use(d.path);\n}\n');
    expect(run('a.js', src).text).toBe(BOM + crlf(FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) {\n  use(d.parentPath);\n}\n'));
  });
  describe('gating by project context', () => {
    const js = FS + 'for (const d of fs.readdirSync(p, { withFileTypes: true })) use(d.path);\n';
    it('output floor 18.20.0 (effective Node): major-only below 18 is REVIEW, exact 18.20.0 and 20 pass, unknown passes', () => {
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: '16.0.0' })).toEqual(['REVIEW:output-floor-not-met']);
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: '18.0.0' })).toEqual(['SAFE:proven-dirent']); // major-only 18: the minor is unknown, compared by major (D46)
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: '18.19.1' })).toEqual(['REVIEW:output-floor-not-met']);
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: '18.20.0' })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: '20.0.0' })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.js', js, { effectiveNode: null })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.js', js)).toEqual(['SAFE:proven-dirent']);
    });
    it('@types/node older than 20 makes a TypeScript site REVIEW (the rewrite would not compile); JavaScript and unknown typesNode are not gated', () => {
      expect(reasons('nexus.dirent-path', 'a.ts', js, { typesNode: 18 })).toEqual(['REVIEW:types-node-too-old']);
      expect(reasons('nexus.dirent-path', 'a.tsx', js, { typesNode: 16 })).toEqual(['REVIEW:types-node-too-old']);
      expect(reasons('nexus.dirent-path', 'a.mts', js, { typesNode: 19 })).toEqual(['REVIEW:types-node-too-old']);
      expect(reasons('nexus.dirent-path', 'a.ts', js, { typesNode: 20 })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.ts', js, { typesNode: 22 })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.ts', js, { typesNode: null })).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.ts', js)).toEqual(['SAFE:proven-dirent']);
      expect(reasons('nexus.dirent-path', 'a.js', js, { typesNode: 16 })).toEqual(['SAFE:proven-dirent']);
    });
    it('a gated site leaves the text byte-identical', () => {
      expect(runRecipe('nexus.dirent-path', 'a.ts', js, { ctx: { typesNode: 18 } }).text).toBe(js);
      expect(runRecipe('nexus.dirent-path', 'a.js', js, { ctx: { effectiveNode: '16.0.0' } }).text).toBe(js);
    });
  });
});

describe('nexus.buffer-ctor-literal (T34)', () => {
  const run = harness('nexus.buffer-ctor-literal');
  const rw = (stmt: string) => run('a.js', stmt + '\n').text.trimEnd();
  it('each literal shape', () => {
    expect(rw("new Buffer('abc');")).toBe("Buffer.from('abc');");
    expect(rw("Buffer('abc');")).toBe("Buffer.from('abc');");
    expect(rw("new Buffer(`abc`);")).toBe('Buffer.from(`abc`);');
    expect(rw('new Buffer(`a${x}b`);')).toBe('Buffer.from(`a${x}b`);');
    expect(rw("new Buffer('6162', 'hex');")).toBe("Buffer.from('6162', 'hex');");
    expect(rw('Buffer([1, 2, ...rest]);')).toBe('Buffer.from([1, 2, ...rest]);');
    expect(rw('new Buffer([]);')).toBe('Buffer.from([]);');
    expect(rw('new Buffer(16);')).toBe('Buffer.alloc(16);');
    expect(rw('Buffer(0);')).toBe('Buffer.alloc(0);');
    expect(rw("new Buffer(('abc'));")).toBe("Buffer.from(('abc'));");
  });
  it('the rest of the expression is untouched (member chain, argument position, comments, spacing)', () => {
    expect(rw("const s = new Buffer( 'abc' /* data */ ).toString('base64');")).toBe("const s = Buffer.from( 'abc' /* data */ ).toString('base64');");
    expect(rw("f(new Buffer('a'), new Buffer(2));")).toBe("f(Buffer.from('a'), Buffer.alloc(2));");
    expect(rw("new  Buffer ('a');")).toBe("Buffer.from ('a');");
  });
  it('REVIEW shapes are left unchanged', () => {
    for (const stmt of ['new Buffer(size);', 'new Buffer(str, enc);', "new Buffer('a', enc);", "new Buffer('a', 'utf8', 3);", 'new Buffer(1.5);', 'new Buffer(-1);', 'new Buffer(0x10);', 'new Buffer(1e3);', 'new Buffer(2000000000);', 'new Buffer(1_000);', 'new Buffer(...a);', 'new Buffer();', 'new Buffer;', 'new Buffer(10, "hex");', "new Buffer(x + 'a');", 'new Buffer(other.buf);']) {
      expect(rw(stmt), stmt).toBe(stmt);
      expect(reasons('nexus.buffer-ctor-literal', 'a.js', stmt + '\n').every((r) => r.startsWith('REVIEW:')), stmt).toBe(true);
    }
  });
  it('ESM named import, destructured require and namespace from node:buffer', () => {
    expect(run('a.mjs', "import { Buffer } from 'buffer';\nexport const x = new Buffer(4);\n").text).toBe("import { Buffer } from 'buffer';\nexport const x = Buffer.alloc(4);\n");
    expect(run('a.js', "const { Buffer } = require('node:buffer');\nnew Buffer('a');\n").text).toBe("const { Buffer } = require('node:buffer');\nBuffer.from('a');\n");
  });
  it('TypeScript', () => {
    expect(run('a.ts', "const b: Buffer = new Buffer('abc');\nconst c = <Buffer>Buffer([1]);\n").text).toBe("const b: Buffer = Buffer.from('abc');\nconst c = <Buffer>Buffer.from([1]);\n");
  });
  it('a file that declares its own Buffer anywhere is untouched, even where the global would be used', () => {
    const src = "function make() { class Buffer {} return new Buffer(); }\nnew Buffer('a');\n";
    const r = run('a.js', src);
    expect(r.text).toBe(src);
    expect(reasons('nexus.buffer-ctor-literal', 'a.js', src)).toEqual(['REVIEW:file-declares-own-buffer', 'REVIEW:file-declares-own-buffer']);
  });
  it('a Buffer from another module or a local object is REVIEW', () => {
    const src = "const { Buffer } = require('safe-buffer');\nnew Buffer('a');\n";
    expect(reasons('nexus.buffer-ctor-literal', 'a.js', src)).toEqual(['REVIEW:buffer-not-node-global']);
    const src2 = "const o = { Buffer: Foo };\nconst { Buffer } = o;\nnew Buffer('a');\n";
    expect(run('a.js', src2).text).toBe(src2);
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf("const a = new Buffer('abc');\nconst b = new Buffer(8);\n");
    expect(run('a.js', src).text).toBe(BOM + crlf("const a = Buffer.from('abc');\nconst b = Buffer.alloc(8);\n"));
  });
});

describe('nexus.fs-truncate-fd (T34)', () => {
  const run = harness('nexus.fs-truncate-fd');
  const FS = "const fs = require('fs');\n";
  it('const from openSync, integer literal, open callback, function expression callback, ESM and TypeScript', () => {
    expect(run('a.js', FS + "const fd = fs.openSync(f, 'r+');\nfs.truncateSync(fd);\nfs.truncate(fd, 4, cb);\n").text).toBe(FS + "const fd = fs.openSync(f, 'r+');\nfs.ftruncateSync(fd);\nfs.ftruncate(fd, 4, cb);\n");
    expect(run('a.js', FS + "fs.open(f, 'r+', function (err, d) { if (!err) fs.truncate(d, 0, done); });\n").text).toContain('fs.ftruncate(d, 0, done)');
    expect(run('a.mjs', "import fs from 'node:fs';\nconst fd = fs.openSync(f, 'w');\nfs.truncateSync(fd, 1);\n").text).toContain('fs.ftruncateSync(fd, 1)');
    expect(run('a.ts', "import * as fs from 'fs';\nconst fd: number = fs.openSync(f, 'w');\nfs.truncateSync(fd, 1);\n").text).toContain('fs.ftruncateSync(fd, 1)');
    expect(run('a.mjs', "import { openSync } from 'fs';\nimport fs from 'fs';\nconst fd = openSync(f, 'w');\nfs.truncateSync(fd, 1);\n").text).toContain('fs.ftruncateSync(fd, 1)');
  });
  it('a path, a template, a variable not known to be a descriptor and fs/promises are never touched or reported', () => {
    const src = FS + "const p = '/tmp/x';\nfs.truncateSync(p, 0);\nfs.truncate(`${d}/x`, 0, cb);\nfs.truncateSync(file.name, 0);\nfs.promises.truncate(3, 0);\n";
    expect(run('a.js', src).text).toBe(src);
    expect(reasons('nexus.fs-truncate-fd', 'a.js', src)).toEqual([]);
  });
  it('a let/var descriptor, a reassigned callback parameter, fd-looking names and .fd are REVIEW', () => {
    for (const [body, reason] of [
      ["let fd = fs.openSync(f, 'r');\nfs.truncateSync(fd, 0);", 'fd-binding-not-const'],
      ["var fd = fs.openSync(f, 'r');\nfs.truncateSync(fd, 0);", 'fd-binding-not-const'],
      ["fs.open(f, 'r+', (err, fd) => { fd = other; fs.truncate(fd, 1, cb); });", 'fd-reassigned'],
      ['fs.truncateSync(logFd, 0);', 'fd-not-proven'],
      ['fs.truncateSync(fd, 0);', 'fd-not-proven'],
      ['fs.truncateSync(handle.fd, 0);', 'fd-property-not-proven'],
      ['fs.truncateSync(3.5, 0);', 'fd-literal-not-integer'],
      ['fs.truncateSync(...args);', 'unexpected-arguments'],
    ] as const) {
      const src = FS + body + '\n';
      expect(run('a.js', src).text, body).toBe(src);
      expect(reasons('nexus.fs-truncate-fd', 'a.js', src), body).toContain(`REVIEW:${reason}`);
    }
  });
  it('a callback that is not the last argument, a different parameter and fs.open from fs/promises are not proven', () => {
    for (const src of [
      FS + "fs.open(f, 'r', (err, fd) => {}, extra);\nconst g = (err, d) => fs.truncateSync(d, 0);\n",
      FS + "fs.open(f, 'r', (fd, err) => { fs.truncateSync(fd, 0); });\n",
      "import fsp from 'node:fs/promises';\nimport fs from 'node:fs';\nconst fd = await fsp.open(f, 'r');\nfs.truncateSync(fd, 0);\n",
    ]) expect(run('a.mjs', src).text, src).toBe(src);
  });
  it('named import and destructured require of a proven descriptor, and a direct require call, are REVIEW', () => {
    const named = "import { truncateSync, openSync } from 'fs';\nconst fd = openSync(f, 'r+');\ntruncateSync(fd, 0);\n";
    expect(run('a.mjs', named).text).toBe(named);
    expect(reasons('nexus.fs-truncate-fd', 'a.mjs', named)).toContain('REVIEW:named-import');
    const des = "const { truncateSync } = require('fs');\ntruncateSync(3, 0);\n";
    expect(run('a.js', des).text).toBe(des);
    expect(reasons('nexus.fs-truncate-fd', 'a.js', des)).toContain('REVIEW:destructured-require');
    const direct = "require('fs').truncateSync(3, 0);\n";
    expect(run('a.js', direct).text).toBe(direct);
    expect(reasons('nexus.fs-truncate-fd', 'a.js', direct)).toContain('REVIEW:direct-require-call');
  });
  it('an undeclared fs is UNPROVEN and unchanged', () => {
    const src = 'fs.truncateSync(3, 0);\n';
    expect(run('a.js', src).text).toBe(src);
    expect(reasons('nexus.fs-truncate-fd', 'a.js', src)).toContain('UNPROVEN:unresolved-binding');
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf(FS + 'fs.truncateSync(3, 0);\n');
    expect(run('a.js', src).text).toBe(BOM + crlf(FS + 'fs.ftruncateSync(3, 0);\n'));
  });
});

describe('nexus.dns-lookup-numeric-family (T34)', () => {
  const run = harness('nexus.dns-lookup-numeric-family');
  it('CommonJS, dns.promises, node:dns/promises, named import, destructured require, TypeScript', () => {
    expect(run('a.js', "const dns = require('dns');\ndns.lookup(h, { family: \"6\" }, cb);\n").text).toBe("const dns = require('dns');\ndns.lookup(h, { family: 6 }, cb);\n");
    expect(run('a.js', "const dns = require('node:dns');\ndns.promises.lookup(h, { all: true, family: '4' });\n").text).toContain('{ all: true, family: 4 }');
    expect(run('a.mjs', "import { lookup } from 'node:dns/promises';\nawait lookup(h, { family: '4' });\n").text).toContain('{ family: 4 }');
    expect(run('a.js', "const { lookup } = require('dns');\nlookup(h, { 'family': '4' }, cb);\n").text).toContain("{ 'family': 4 }");
    expect(run('a.ts', "import * as dns from 'dns';\ndns.lookup(h, { family: '4' as any }, cb);\n").text).toContain("family: '4' as any");
  });
  it('only the second argument options literal is used', () => {
    for (const src of [
      "const dns = require('dns');\ndns.lookup({ family: '4' }, cb);\n",
      "const dns = require('dns');\ndns.lookup(h, opts, cb);\n",
      "const dns = require('dns');\ndns.lookup(h, { ...o, family: fam }, cb);\n",
      "const dns = require('dns');\ndns.lookup(h, { family }, cb);\n",
      "const dns = require('dns');\ndns.lookup(h, { family: `${x}` }, cb);\n",
    ]) expect(run('a.js', src).text, src).toBe(src);
  });
  it('other digit strings are REVIEW, IPv4/IPv6 and numbers are silent', () => {
    for (const v of ["'0'", "'04'", "' 4'"]) {
      const src = `const dns = require('dns');\ndns.lookup(h, { family: ${v} }, cb);\n`;
      expect(run('a.js', src).text).toBe(src);
      expect(reasons('nexus.dns-lookup-numeric-family', 'a.js', src)).toEqual(['REVIEW:family-string-not-4-or-6']);
    }
    for (const v of ["'IPv4'", "'IPv6'", '4', '0', "'any'"]) {
      const src = `const dns = require('dns');\ndns.lookup(h, { family: ${v} }, cb);\n`;
      expect(reasons('nexus.dns-lookup-numeric-family', 'a.js', src)).toEqual([]);
    }
  });
  it('a no-substitution template and one call with two sites', () => {
    expect(run('a.js', "const dns = require('dns');\ndns.lookup(h, { family: `4` }, cb);\ndns.lookup(h, { family: '6', hints: dns.ADDRCONFIG }, cb);\n").text).toBe("const dns = require('dns');\ndns.lookup(h, { family: 4 }, cb);\ndns.lookup(h, { family: 6, hints: dns.ADDRCONFIG }, cb);\n");
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf("const dns = require('dns');\ndns.lookup(h, {\n  family: '4',\n}, cb);\n");
    expect(run('a.js', src).text).toBe(BOM + crlf("const dns = require('dns');\ndns.lookup(h, {\n  family: 4,\n}, cb);\n"));
  });
});

describe('nexus.create-require-from-path (T34)', () => {
  const run = harness('nexus.create-require-from-path');
  const M = "const Module = require('module');\n";
  it('proven absolute arguments', () => {
    for (const arg of ['__filename', '__dirname', "'/srv/app/'", '`/srv/${name}`', '`${__dirname}/x.js`', "__dirname + '/x.js'", "path.resolve('x')", "path.join(__dirname, 'x.js')", "path.dirname(__filename)", "path.join(path.dirname(__filename), 'a')", 'fileURLToPath(u)', '(__filename)']) {
      const src = M + "const path = require('path');\nconst { fileURLToPath } = require('url');\n" + `Module.createRequireFromPath(${arg});\n`;
      const out = run('a.js', src).text;
      expect(out, arg).toContain(`Module.createRequire(${arg})`);
    }
  });
  it('a const proven absolute and the ESM fileURLToPath pattern', () => {
    expect(run('a.js', M + "const here = __dirname;\nModule.createRequireFromPath(here);\n").text).toContain('Module.createRequire(here)');
    const esm = "import Module from 'module';\nimport { fileURLToPath } from 'node:url';\nconst __filename = fileURLToPath(import.meta.url);\nModule.createRequireFromPath(__filename);\n";
    expect(run('a.mjs', esm).text).toContain('Module.createRequire(__filename)');
  });
  it('direct require(module) and TypeScript import forms', () => {
    expect(run('a.js', "const r = require('module').createRequireFromPath(__filename);\n").text).toBe("const r = require('module').createRequire(__filename);\n");
    expect(run('a.ts', "import * as Module from 'node:module';\nModule.createRequireFromPath(__dirname);\n").text).toContain('Module.createRequire(__dirname)');
    expect(run('a.ts', "import Module = require('module');\nModule.createRequireFromPath(__dirname);\n").text).toContain('Module.createRequire(__dirname)');
  });
  it('not provably absolute is REVIEW and unchanged', () => {
    for (const arg of ['dir', "'./x.js'", "'C:\\\\app\\\\x.js'", "path.join('a', 'b')", 'import.meta.url', 'file', 'x + __dirname', "__dirname + '/x', 2", '...args', '', 'fn()']) {
      const src = M + "const path = require('path');\nlet later = __dirname;\n" + `Module.createRequireFromPath(${arg});\n`;
      expect(run('a.js', src).text, arg).toBe(src);
      expect(reasons('nexus.create-require-from-path', 'a.js', src), arg).toContain('REVIEW:argument-not-provably-absolute');
    }
    const lt = M + 'let here = __dirname;\nModule.createRequireFromPath(here);\n';
    expect(run('a.js', lt).text).toBe(lt);
  });
  it('a locally declared __dirname is not the global and is not proven', () => {
    const src = M + 'function f(__dirname) { return Module.createRequireFromPath(__dirname); }\n';
    expect(run('a.js', src).text).toBe(src);
  });
  it('named import, destructured require and module.constructor are REVIEW', () => {
    const named = "import { createRequireFromPath } from 'module';\ncreateRequireFromPath(__filename);\n";
    expect(run('a.mjs', named).text).toBe(named);
    expect(reasons('nexus.create-require-from-path', 'a.mjs', named)).toEqual(['REVIEW:named-import']);
    const des = "const { createRequireFromPath } = require('module');\ncreateRequireFromPath(__filename);\n";
    expect(reasons('nexus.create-require-from-path', 'a.js', des)).toContain('REVIEW:destructured-require');
    const ctor = 'const r = module.constructor.createRequireFromPath(__filename);\n';
    expect(run('a.js', ctor).text).toBe(ctor);
    expect(reasons('nexus.create-require-from-path', 'a.js', ctor)).toEqual(['REVIEW:module-constructor']);
  });
  it('output floor 12.2.0: a project known to run below 12.2 stays unchanged, unknown and 14 are rewritten', () => {
    const src = M + 'Module.createRequireFromPath(__filename);\n';
    expect(reasons('nexus.create-require-from-path', 'a.js', src, { effectiveNode: '12.1.0' })).toEqual(['REVIEW:output-floor-not-met']);
    expect(reasons('nexus.create-require-from-path', 'a.js', src, { effectiveNode: '11.0.0' })).toEqual(['REVIEW:output-floor-not-met']);
    expect(reasons('nexus.create-require-from-path', 'a.js', src, { effectiveNode: '12.0.0' })).toEqual(['SAFE:absolute-argument']); // major-only: the minor is unknown, compared by major (D46)
    expect(reasons('nexus.create-require-from-path', 'a.js', src, { effectiveNode: '14.0.0' })).toEqual(['SAFE:absolute-argument']);
    expect(reasons('nexus.create-require-from-path', 'a.js', src)).toEqual(['SAFE:absolute-argument']);
  });
  it('CRLF and BOM are kept', () => {
    const src = BOM + crlf(M + 'Module.createRequireFromPath(__filename);\n');
    expect(run('a.js', src).text).toBe(BOM + crlf(M + 'Module.createRequire(__filename);\n'));
  });
});
