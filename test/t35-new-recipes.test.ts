import { describe, it, expect } from 'vitest';
import { runRecipe } from './recipe-harness.js';
import { toRecipeContext } from './catalogue-cases.js';
import type { RecipeContext } from '../src/core/recipe.js';

// T35 part 1: edge cases of the five new recipes beyond the catalogue case files. Every call goes through the shared harness.
const run = (id: string, file: string, src: string, ctx?: RecipeContext) => runRecipe(id, file, src, { ctx });
const same = (id: string, file: string, src: string, ctx?: RecipeContext) => {
  const r = run(id, file, src, ctx);
  expect(r.text).toBe(src);
  expect(r.edits).toBe(0);
  return r;
};
const reasons = (r: ReturnType<typeof run>) => r.sites.map((s) => `${s.confidence}:${s.reason}`);

describe('T35 nexus.add-new-to-node-classes', () => {
  const id = 'nexus.add-new-to-node-classes';
  it('rewrites every zlib class of the table, with default and namespace imports and TypeScript', () => {
    const names = ['Gzip', 'Gunzip', 'Deflate', 'DeflateRaw', 'Inflate', 'InflateRaw', 'Unzip'];
    const src = "import zlib from 'node:zlib';\n" + names.map((n) => `zlib.${n}();`).join('\n') + '\n';
    const r = run(id, 'a.ts', src);
    expect(r.text).toBe("import zlib from 'node:zlib';\n" + names.map((n) => `new zlib.${n}();`).join('\n') + '\n');
    expect(r.edits).toBe(names.length);
    expect(run(id, 'b.ts', "import * as http from 'http';\nconst a = http.Agent({ keepAlive: true });\n").text).toBe("import * as http from 'http';\nconst a = new http.Agent({ keepAlive: true });\n");
  });
  it('a const alias of the module is proven; chained use keeps the right precedence', () => {
    const r = run(id, 'a.js', "const zlib = require('zlib');\nconst z = zlib;\nconst out = z.Gzip().pipe(sink);\n");
    expect(r.text).toBe("const zlib = require('zlib');\nconst z = zlib;\nconst out = new z.Gzip().pipe(sink);\n");
  });
  it('REVIEW: repl.Recoverable is not equivalent with new (it returns undefined without new; executed on Node 24.22.3)', () => {
    const src = "const repl = require('repl');\nrepl.Recoverable(err);\n";
    expect(reasons(same(id, 'a.js', src))).toContain('REVIEW:no-new-guard-not-equivalent');
  });
  it('REVIEW: a direct require(...).Class() call (new would bind to the require call)', () => {
    const src = "require('zlib').Gzip();\n";
    expect(reasons(same(id, 'a.js', src))).toEqual(['REVIEW:direct-require-call']);
  });
  it('REVIEW: optional call, optional chain and named import', () => {
    const src = "const zlib = require('zlib');\nzlib.Gzip?.();\nzlib?.Gzip();\n";
    const r = same(id, 'a.js', src);
    expect(reasons(r)).toEqual(['REVIEW:optional-call', 'REVIEW:optional-call']);
    expect(reasons(same(id, 'b.mjs', "import { Agent } from 'http';\nAgent();\n"))).toEqual(['REVIEW:named-import']);
  });
  it('REVIEW: a call that is the callee of new', () => {
    const src = "const zlib = require('zlib');\nconst x = new (zlib.Gzip())();\n";
    expect(reasons(same(id, 'a.js', src))).toEqual(['REVIEW:call-is-new-callee']);
  });
  it('REVIEW: a require that is a local function is not proven to be Node', () => {
    const src = "function require(x) { return {}; }\nconst z = require('zlib');\nz.Gzip();\n";
    same(id, 'a.js', src);
  });
  it('UNPROVEN: an undeclared zlib is reported, never rewritten', () => {
    const r = same(id, 'a.js', 'zlib.Gzip();\n');
    expect(reasons(r)).toEqual(['UNPROVEN:unresolved-binding']);
  });
  it('keeps comments, CRLF and BOM bytes outside the insertion', () => {
    const src = "\uFEFFconst zlib = require('zlib');\r\n// keep\r\nconst   g = zlib.Gzip(  { level: 1 }  );\r\n";
    expect(run(id, 'a.js', src).text).toBe("\uFEFFconst zlib = require('zlib');\r\n// keep\r\nconst   g = new zlib.Gzip(  { level: 1 }  );\r\n");
  });
});

describe('T35 nexus.crypto-hash-ctor', () => {
  const id = 'nexus.crypto-hash-ctor';
  it('rewrites Hash and Hmac in ESM, keeps arguments and formatting, handles nesting', () => {
    const src = "import crypto from 'node:crypto';\nconst d = new crypto.Hmac('sha256',   new crypto.Hash('sha1').digest(), { encoding: 'utf8' }).digest('hex');\n";
    expect(run(id, 'a.mjs', src).text).toBe("import crypto from 'node:crypto';\nconst d = crypto.createHmac('sha256',   crypto.createHash('sha1').digest(), { encoding: 'utf8' }).digest('hex');\n");
  });
  it('multi-line call keeps its layout', () => {
    const src = "const crypto = require('crypto');\nconst h = new crypto.Hash(\n  'sha256',\n  { outputLength: 8 },\n);\n";
    expect(run(id, 'a.js', src).text).toBe("const crypto = require('crypto');\nconst h = crypto.createHash(\n  'sha256',\n  { outputLength: 8 },\n);\n");
  });
  it('REVIEW: arity outside 1-2 (Hash) and 2-3 (Hmac), spread, subclass', () => {
    const src = "const crypto = require('crypto');\nnew crypto.Hash('a', {}, 3);\nnew crypto.Hmac('a', 'k', {}, 4);\ncrypto.Hmac(...args);\nclass X extends crypto.Hash {}\n";
    const r = same(id, 'a.js', src);
    expect(reasons(r).filter((x) => x === 'REVIEW:unexpected-arguments')).toHaveLength(3);
    expect(reasons(r)).toContain('REVIEW:subclass');
  });
  it('REVIEW: destructured require, direct require, comment between new and the callee', () => {
    expect(reasons(same(id, 'a.js', "const { Hmac } = require('crypto');\nHmac('a', 'k');\n"))).toEqual(['REVIEW:destructured-require']);
    expect(reasons(same(id, 'a.js', "require('crypto').Hmac('a', 'k');\n"))).toEqual(['REVIEW:direct-require-call']);
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\nnew /* x */ crypto.Hash('a');\n"))).toEqual(['REVIEW:comment-after-new']);
  });
  it('the factory call result is the same class: instanceof and static reads are not touched', () => {
    const src = "const crypto = require('crypto');\nconst ok = h instanceof crypto.Hash;\n";
    same(id, 'a.js', src);
  });
  it('differential: the rewritten forms give the same digests on this Node (executed, not copied)', async () => {
    const crypto = (await import('node:crypto')) as unknown as { createHash(a: string): { update(s: string): { digest(e: string): string } }; createHmac(a: string, k: string): { update(s: string): { digest(e: string): string } }; Hash: new (a: string) => { update(s: string): { digest(e: string): string } }; Hmac: new (a: string, k: string) => { update(s: string): { digest(e: string): string } } };
    process.noDeprecation = true;
    expect(new crypto.Hash('sha256').update('a').digest('hex')).toBe(crypto.createHash('sha256').update('a').digest('hex'));
    expect(new crypto.Hmac('sha256', 'k').update('a').digest('hex')).toBe(crypto.createHmac('sha256', 'k').update('a').digest('hex'));
  });
});

describe('T35 nexus.rsa-pss-options', () => {
  const id = 'nexus.rsa-pss-options';
  it('renames both legacy keys, keeps quotes and the other options', () => {
    const src = "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', {\n  modulusLength: 2048,\n  'hash': \"sha256\",\n  mgf1Hash,\n  hash2: 1,\n});\n";
    expect(run(id, 'a.js', src).text).toBe("const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', {\n  modulusLength: 2048,\n  'hashAlgorithm': \"sha256\",\n  mgf1HashAlgorithm: mgf1Hash,\n  hash2: 1,\n});\n");
  });
  it('works for the callback form in ESM', () => {
    const r = run(id, 'a.mjs', "import crypto from 'node:crypto';\ncrypto.generateKeyPair('rsa-pss', { hash: 'sha512' }, (e, pub, priv) => {});\n");
    expect(r.text).toContain("{ hashAlgorithm: 'sha512' }");
  });
  it('REVIEW: options in a variable, both spellings, named import, key type in a variable', () => {
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', opts);\n"))).toEqual(['REVIEW:options-not-object-literal']);
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', { hash: 'a', hashAlgorithm: 'b' });\n"))).toEqual(['REVIEW:old-and-new-name-both-present']);
    expect(reasons(same(id, 'a.mjs', "import { generateKeyPairSync } from 'crypto';\ngenerateKeyPairSync('rsa-pss', { hash: 'a' });\n"))).toEqual(['REVIEW:named-import']);
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\ncrypto.generateKeyPairSync(kind, { hash: 'a' });\n"))).toEqual(['REVIEW:key-type-not-literal']);
  });
  it('REVIEW: a computed key, a method or a getter in the options', () => {
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', { [k]: 1, hash: 'a' });\n"))).toEqual(['REVIEW:option-member-not-plain']);
    expect(reasons(same(id, 'a.js', "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', { get hash() { return 'a'; } });\n"))).toEqual(['REVIEW:option-member-not-plain']);
  });
  it('outputFloor 16.10.0: a project on Node 14 or 16.0 gets REVIEW output-floor-not-met; 16.10+ and unknown are rewritten', () => {
    const src = "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', { hash: 'sha256' });\n";
    const mk = (effectiveNode: string | null): RecipeContext => ({ effectiveNode });
    for (const eff of ['14.0.0', '14.21.3', '16.9.0']) {
      const r = same(id, 'a.js', src, mk(eff));
      expect(reasons(r)).toEqual(['REVIEW:output-floor-not-met']);
    }
    for (const eff of ['16.10.0', '16.20.2', '18.0.0', '24.0.0', null]) expect(run(id, 'a.js', src, mk(eff)).edits).toBe(1);
    expect(run(id, 'a.js', src).edits).toBe(1);
  });
  it('differential: the old and new names produce the same key details on this Node (executed, not copied)', async () => {
    const { generateKeyPairSync } = (await import('node:crypto')) as unknown as { generateKeyPairSync(t: string, o: object): { publicKey: { asymmetricKeyDetails: object } } };
    process.noDeprecation = true;
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    const b = generateKeyPairSync('rsa-pss', { modulusLength: 1024, hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256', saltLength: 32 }).publicKey.asymmetricKeyDetails;
    if (nodeMajor >= 26) {
      expect(() => generateKeyPairSync('rsa-pss', { modulusLength: 1024, hash: 'sha256', mgf1Hash: 'sha256', saltLength: 32 })).toThrow(/no longer supported/i);
      expect(b).toMatchObject({ hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256', saltLength: 32 });
    } else {
      const a = generateKeyPairSync('rsa-pss', { modulusLength: 1024, hash: 'sha256', mgf1Hash: 'sha256', saltLength: 32 }).publicKey.asymmetricKeyDetails;
      expect(b).toEqual(a);
    }
  });
});

describe('T35 nexus.process-mainmodule', () => {
  const id = 'nexus.process-mainmodule';
  const cjs = toRecipeContext({ moduleSystem: 'commonjs' });
  const esm = toRecipeContext({ moduleSystem: 'esm' });
  const unknown = toRecipeContext({ moduleSystem: 'unknown' });
  it('rewrites in a CommonJS file: optional chaining, typeof, filename reads', () => {
    const src = "const dir = process.mainModule.filename;\nconst t = typeof process.mainModule;\nconst o = process.mainModule?.paths;\nif (process.mainModule === module) start();\n";
    const r = run(id, 'a.js', src, cjs);
    expect(r.text).toBe("const dir = require.main.filename;\nconst t = typeof require.main;\nconst o = require.main?.paths;\nif (require.main === module) start();\n");
    expect(r.edits).toBe(4);
  });
  it('REVIEW, never a rewrite, for ESM, unknown and a missing context', () => {
    const src = 'console.log(process.mainModule);\n';
    expect(reasons(same(id, 'a.js', src, esm))).toEqual(['REVIEW:module-system-esm']);
    expect(reasons(same(id, 'a.js', src, unknown))).toEqual(['REVIEW:module-system-unknown']);
    expect(reasons(same(id, 'a.js', src))).toEqual(['REVIEW:no-project-context']);
    expect(reasons(same(id, 'a.js', src, { effectiveNode: '18.0.0' }))).toEqual(['REVIEW:no-project-context']);
  });
  it('the context is asked for the file of the analysed source (project-relative path)', () => {
    const seen: string[] = [];
    const ctx: RecipeContext = { moduleSystem: (f) => { seen.push(f); return f.endsWith('.cjs') ? 'commonjs' : 'esm'; } };
    expect(run(id, 'src/main.cjs', 'const m = process.mainModule;\n', ctx).edits).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((f) => f === 'src/main.cjs')).toBe(true);
    expect(run(id, 'src/main.js', 'const m = process.mainModule;\n', ctx).edits).toBe(0);
  });
  it('REVIEW even in a CommonJS file: ES module syntax in the file (TypeScript/Babel output format is not visible)', () => {
    const src = "import x from './x';\nconsole.log(process.mainModule);\n";
    expect(reasons(same(id, 'a.ts', src, cjs))).toEqual(['REVIEW:esm-syntax-in-file']);
    expect(reasons(same(id, 'b.ts', 'export const m = process.mainModule;\n', cjs))).toEqual(['REVIEW:esm-syntax-in-file']);
    expect(reasons(same(id, 'c.js', 'console.log(import.meta.url, process.mainModule);\n', cjs))).toEqual(['REVIEW:esm-syntax-in-file']);
  });
  it('REVIEW: the file declares its own require, assigns or deletes process.mainModule, or uses another access shape', () => {
    expect(reasons(same(id, 'a.js', "const require = createRequire(base);\nprocess.mainModule;\n", cjs))).toEqual(['REVIEW:require-declared-in-file']);
    expect(reasons(same(id, 'a.js', 'process.mainModule = fake;\n', cjs))).toEqual(['REVIEW:assignment-target']);
    expect(reasons(same(id, 'a.js', 'delete process.mainModule;\n', cjs))).toEqual(['REVIEW:assignment-target']);
    expect(reasons(same(id, 'a.js', "const a = process['mainModule'];\nconst { mainModule } = process;\n", cjs))).toEqual(['REVIEW:element-access', 'REVIEW:destructured']);
    expect(reasons(same(id, 'a.js', 'const a = process /* c */ . mainModule;\n', cjs))).toEqual(['REVIEW:comment-in-access']);
  });
  it('a local process is not the global: untouched, even in CommonJS', () => {
    same(id, 'a.js', 'function f(process) { return process.mainModule; }\nconst g = (process) => process.mainModule;\n', cjs);
  });
  it('differential: process.mainModule is require.main in this CommonJS run (executed, not copied)', async () => {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync(process.execPath, ['-e', 'process.noDeprecation=true; console.log(process.mainModule === require.main)'], { encoding: 'utf8' });
    expect(out.trim()).toBe('true');
  });
});

describe('T35 nexus.sys-to-util', () => {
  const id = 'nexus.sys-to-util';
  it('rewrites import, side-effect import, export-from, dynamic import, import-equals and require, keeping quotes and prefix', () => {
    const src = [
      "import a from 'sys';",
      'import b from "node:sys";',
      "import 'sys';",
      "export * from 'sys';",
      "export { inherits } from 'node:sys';",
      "const c = await import('sys');",
      "import d = require('sys');",
      "const e = require(`node:sys`);",
      '',
    ].join('\n');
    const r = run(id, 'a.ts', src);
    expect(r.text).toBe(src.replace(/sys/g, 'util'));
    expect(r.edits).toBe(8);
  });
  it('a createRequire result is proven; a local require function is REVIEW', () => {
    const ok = run(id, 'a.mjs', "import { createRequire } from 'module';\nconst require = createRequire(import.meta.url);\nconst s = require('sys');\n");
    expect(ok.text).toContain("require('util')");
    const bad = same(id, 'a.js', "function require(x) { return x; }\nrequire('sys');\n");
    expect(reasons(bad)).toEqual(['REVIEW:require-not-proven']);
  });
  it('REVIEW every site when the file names sys anywhere else (mocks, resolve, stubs, declare module)', () => {
    for (const other of ["jest.mock('sys');", "vi.mock('node:sys');", "require.resolve('sys');", "proxyquire('./x', { 'sys': stub });", "declare module 'sys' {}"]) {
      const src = `const sys = require('sys');\n${other}\n`;
      const r = same(id, 'a.ts', src);
      expect(reasons(r)).toContain('REVIEW:sys-literal-elsewhere');
    }
  });
  it('differential: sys and node:sys are the util module object on this Node (executed, not copied)', async () => {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync(process.execPath, ['-e', "process.noDeprecation=true; console.log(require('sys') === require('util'), require('node:sys') === require('util'))"], { encoding: 'utf8' });
    expect(out.trim()).toBe('true true');
  });
});
