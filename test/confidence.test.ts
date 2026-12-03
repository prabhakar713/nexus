import { describe, it, expect } from 'vitest';
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { analyseText, detectInDir, detectInText } from '../src/detect/index.js';
import { makeDir } from './helpers.js';

const conf = (src: string, file = 'a.js') => detectInText(file, src).map((f) => `${f.ruleId}:${f.confidence}`);

describe('confidence on detect findings (T16)', () => {
  it('SAFE: binding proven through an import', () => {
    expect(conf("import crypto from 'crypto';\ncrypto.createCipher('a','b');\n")).toEqual(['NX-R001:SAFE']);
  });
  it('SAFE: binding proven through require, a const alias and createRequire', () => {
    expect(conf("const crypto = require('crypto');\ncrypto.createCipher('a','b');\n")).toEqual(['NX-R001:SAFE']);
    expect(conf("import crypto from 'crypto';\nconst c = crypto;\nc.createCipher('a','b');\n")).toEqual(['NX-R001:SAFE']);
    expect(conf("import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nrequire('crypto').createCipher('a','b');\n", 'a.mjs')).toEqual(['NX-R001:SAFE']);
  });
  it('REVIEW: a local function named require is resolved but not provably the Node.js require', () => {
    expect(conf("function require(x) { return x; }\nrequire('crypto').createCipher('a','b');\n")).toEqual(['NX-R001:REVIEW']);
  });
  it('REVIEW: rules whose replacement needs a human decision cap at REVIEW (Buffer constructor)', () => {
    expect(conf("const b = new Buffer(10);\nconst c = Buffer('x');\n")).toEqual(['NX-R012:REVIEW', 'NX-R012:REVIEW']);
  });
  it('UNPROVEN: a property named _headers has an unknown receiver', () => {
    expect(conf('res._headers;\n')).toEqual(['NX-R011:UNPROVEN']);
  });
  it('a static element access is resolved like a property access', () => {
    expect(conf("import crypto from 'crypto';\ncrypto['createCipher']('a','b');\n")).toEqual(['NX-R001:SAFE']);
  });
  it('findings stay file and line only, plus the label', () => {
    const f = detectInText('a.js', "const crypto = require('crypto');\ncrypto.createCipher('a', 'SUPERSECRET-123');\n");
    expect(JSON.stringify(f)).not.toContain('SUPERSECRET-123');
    expect(Object.keys(f[0]).sort()).toEqual(['column', 'confidence', 'file', 'line', 'message', 'ruleId', 'severity']);
    expect(typeof f[0].column).toBe('number');
  });
});

async function verdictOf(files: Record<string, string>) {
  return detectInDir(makeDir({ 'package.json': '{}\n', ...files }));
}

describe('verdict and coverage (T16)', () => {
  it('CLEAN only when nothing was found and nothing is unknown', async () => {
    const r = await verdictOf({ 'src/a.js': 'const a = 1;\nmodule.exports = a;\n' });
    expect(r.verdict).toBe('CLEAN');
    expect(r.complete).toBe(true);
    expect(r.coverage).toMatchObject({ resolved: 0, total: 0, ratio: 1, byConfidence: { SAFE: 0, REVIEW: 0, UNPROVEN: 0 } });
    expect(r.files).toEqual([{ file: 'src/a.js', status: 'ok' }]);
  });
  it('NEGATIVE: a shadowed lookalike is resolved to a local binding and is CLEAN, not noise', async () => {
    const r = await verdictOf({ 'src/a.js': "const crypto = { createCipher() {} };\ncrypto.createCipher();\nfunction f(util) { return util.isArray(1); }\n" });
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('CLEAN');
  });
  it('FINDINGS when a resolved finding exists; counts by confidence', async () => {
    const r = await verdictOf({ 'src/a.js': "const crypto = require('crypto');\ncrypto.createCipher('a','b');\nnew Buffer(5);\n" });
    expect(r.verdict).toBe('FINDINGS');
    expect(r.coverage.byConfidence).toEqual({ SAFE: 1, REVIEW: 1, UNPROVEN: 0 });
    expect(r.coverage).toMatchObject({ resolved: 2, total: 2, ratio: 1 });
  });
  it('INCONCLUSIVE: a dynamic require can never be CLEAN', async () => {
    const r = await verdictOf({ 'src/a.js': "const name = process.argv[2];\nconst m = require(name);\nm.run();\n" });
    expect(r.findings).toEqual([]);
    expect(r.unproven).toEqual([{ file: 'src/a.js', line: 2, reason: 'dynamic-require' }]);
    expect(r.verdict).toBe('INCONCLUSIVE');
    expect(r.complete).toBe(false);
    expect(r.coverage).toMatchObject({ resolved: 0, total: 1, ratio: 0, byConfidence: { UNPROVEN: 1 } });
  });
  it('a dynamic import of a computed specifier is unproven; a relative-looking one is not', () => {
    expect(analyseText('a.js', "const m = await import(name);\n").unproven.map((u) => u.reason)).toEqual(['dynamic-import']);
    expect(analyseText('a.js', "const m = require('./plugins/' + name);\nconst n = require(`./x/${name}`);\n").unproven).toEqual([]);
  });
  it('INCONCLUSIVE: a computed property on a Node.js module', async () => {
    const r = await verdictOf({ 'src/a.js': "const crypto = require('crypto');\nconst fn = process.argv[2];\ncrypto[fn]('a');\n" });
    expect(r.unproven.map((u) => u.reason)).toEqual(['computed-property']);
    expect(r.verdict).toBe('INCONCLUSIVE');
  });
  it('INCONCLUSIVE: spreading a module, or a rest element of a destructured require', async () => {
    const a = analyseText('a.js', "const util = require('util');\nconst all = { ...util };\n");
    expect(a.unproven.map((u) => u.reason)).toEqual(['spread']);
    const b = analyseText('b.js', "const { inspect, ...rest } = require('util');\n");
    expect(b.unproven.map((u) => u.reason)).toEqual(['spread']);
    const c = analyseText('c.js', "const k = 'isArray';\nconst { [k]: f } = require('util');\n");
    expect(c.unproven.map((u) => u.reason)).toEqual(['computed-property']);
  });
  it('INCONCLUSIVE: an unresolved binding (module name used with no import or declaration)', async () => {
    const r = await verdictOf({ 'src/a.js': "crypto.createCipher('a','b');\n" });
    expect(r.findings).toEqual([]);
    expect(r.unproven).toEqual([{ file: 'src/a.js', line: 1, reason: 'unresolved-binding' }]);
    expect(r.verdict).toBe('INCONCLUSIVE');
  });
  it('INCONCLUSIVE: a reassignable alias of a module', () => {
    expect(analyseText('a.js', "import crypto from 'crypto';\nlet c = crypto;\nc.createCipher('a','b');\n").unproven.map((u) => u.reason)).toEqual(['reassignable-alias']);
  });
  it('INCONCLUSIVE: a skipped large file', async () => {
    const dir = makeDir({ 'package.json': '{}\n', 'src/small.js': 'const a = 1;\n' });
    writeFileSync(path.join(dir, 'src/big.js'), '// ' + 'x'.repeat(2 * 1024 * 1024 + 10) + '\n');
    const r = await detectInDir(dir);
    expect(r.skipped).toEqual([{ file: 'src/big.js', reason: 'larger than 2 MiB' }]);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('INCONCLUSIVE');
    expect(r.files.find((f) => f.file === 'src/big.js')).toEqual({ file: 'src/big.js', status: 'skipped', reason: 'larger than 2 MiB' });
  });
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('INCONCLUSIVE: a file that errored', async () => {
    const dir = makeDir({ 'package.json': '{}\n', 'src/a.js': 'const a = 1;\n' });
    chmodSync(path.join(dir, 'src/a.js'), 0o000);
    try {
      const r = await detectInDir(dir);
      expect(r.errors.map((e) => e.file)).toEqual(['src/a.js']);
      expect(r.verdict).toBe('INCONCLUSIVE');
      expect(r.files).toEqual([{ file: 'src/a.js', status: 'error', reason: expect.any(String) }]);
    } finally {
      chmodSync(path.join(dir, 'src/a.js'), 0o644);
    }
  });
  it('FINDINGS still reports complete=false when something is also unproven', async () => {
    const r = await verdictOf({ 'src/a.js': "const crypto = require('crypto');\ncrypto.createCipher('a','b');\nconst m = require(process.argv[2]);\n" });
    expect(r.verdict).toBe('FINDINGS');
    expect(r.complete).toBe(false);
  });
  it('an UNPROVEN finding (_headers) alone is INCONCLUSIVE, never CLEAN', async () => {
    const r = await verdictOf({ 'src/a.js': 'res._headers;\n' });
    expect(r.findings).toHaveLength(1);
    expect(r.verdict).toBe('INCONCLUSIVE');
  });
  it('a source file under dist, build or coverage is not read and the verdict is INCONCLUSIVE', async () => {
    const r = await verdictOf({
      'src/ok.js': 'const a = 1;\n',
      'src/dist/old.js': "const util = require('util');\nutil.isArray([]);\n",
      'node_modules/pkg/dist/old.js': "const util = require('util');\nutil.isArray([]);\n",
    });
    expect(r.findings).toEqual([]);
    expect(r.skipped).toEqual([{ file: 'src/dist', reason: 'generated directory' }]);
    expect(r.verdict).toBe('INCONCLUSIVE');
    expect(JSON.stringify(r)).not.toContain('isArray');
  });
  it('a file that is not valid UTF-8 is skipped and the verdict is INCONCLUSIVE', async () => {
    const dir = makeDir({ 'package.json': '{}\n' });
    writeFileSync(path.join(dir, 'bad.js'), Buffer.from([0x63, 0x6f, 0x6e, 0x73, 0x74, 0x20, 0xff, 0xfe, 0x0a]));
    const r = await detectInDir(dir);
    expect(r.skipped).toEqual([{ file: 'bad.js', reason: 'not valid UTF-8' }]);
    expect(r.verdict).toBe('INCONCLUSIVE');
  });
});
