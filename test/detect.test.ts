import { describe, it, expect } from 'vitest';
import { detectInText, detectInDir } from '../src/detect/index.js';
import { makeDir } from './helpers.js';

const ids = (src: string, file = 'a.ts') => detectInText(file, src).map((f) => `${f.ruleId}@${f.line}`);

describe('detect rules', () => {
  it('flags crypto.createCipher through a namespace import', () => {
    expect(ids("import * as crypto from 'node:crypto';\nconst c = crypto.createCipher('aes', 'k');\n")).toEqual(['NX-R001@2']);
  });
  it('flags crypto.createDecipher through a default import', () => {
    expect(ids("import crypto from 'crypto';\ncrypto.createDecipher('aes', 'k');\n")).toEqual(['NX-R001@2']);
  });
  it('flags a named import', () => {
    expect(ids("import { createCipher } from 'node:crypto';\n")).toEqual(['NX-R001@1']);
  });
  it('flags a destructured require (also covers the known gap of the util-is-array recipe)', () => {
    expect(ids("const { isArray } = require('util');\nisArray([]);\n", 'a.js')).toEqual(['NX-R009@1']);
  });
  it('flags require(...).member directly', () => {
    expect(ids("require('crypto').createCipher('a','b');\n", 'a.js')).toEqual(['NX-R001@1']);
  });
  it('NEGATIVE: a local object named crypto is not flagged', () => {
    expect(ids("const crypto = { createCipher() {} };\ncrypto.createCipher();\n")).toEqual([]);
  });
  it('NEGATIVE: a different module named crypto is not flagged', () => {
    expect(ids("import crypto from './crypto';\ncrypto.createCipher();\n")).toEqual([]);
  });
  it('flags process.assert on the global, not on a local variable named process', () => {
    expect(ids("process.assert(true);\n", 'a.js')).toEqual(['NX-R006@1']);
    expect(ids("const process = { assert() {} };\nprocess.assert();\n", 'a.js')).toEqual([]);
  });
  it('flags import assertions but not import attributes (static)', () => {
    expect(ids("import d from './d.json' assert { type: 'json' };\n")).toEqual(['NX-R010@1']);
    expect(ids("import d from './d.json' with { type: 'json' };\n")).toEqual([]);
  });
  it('flags import assertions in dynamic import', () => {
    expect(ids("const d = await import('./d.json', { assert: { type: 'json' } });\n")).toEqual(['NX-R010@1']);
    expect(ids("const d = await import('./d.json', { with: { type: 'json' } });\n")).toEqual([]);
  });
  it('flags url.parse and does not flag new URL', () => {
    expect(ids("import url from 'node:url';\nurl.parse('http://x');\nnew URL('http://x');\n")).toEqual(['NX-R003@2']);
  });
  it('flags tls.createSecurePair and SlowBuffer', () => {
    expect(ids("import tls from 'tls';\ntls.createSecurePair();\n")).toEqual(['NX-R002@2']);
    expect(ids("import { SlowBuffer } from 'buffer';\n")).toEqual(['NX-R004@1']);
  });
  it('flags fs.F_OK and util._extend and util.log', () => {
    expect(ids("import fs from 'fs';\nfs.access('x', fs.F_OK, () => {});\n")).toEqual(['NX-R005@2']);
    expect(ids("import util from 'util';\nutil._extend({}, {});\nutil.log('x');\n")).toEqual(['NX-R007@2', 'NX-R008@3']);
  });
  it('flags a _headers property as verify-level', () => {
    const f = detectInText('a.js', 'res._headers;\n');
    expect(f.map((x) => [x.ruleId, x.severity])).toEqual([['NX-R011', 'verify']]);
  });
  it('findings never contain source code', () => {
    const f = detectInText('a.ts', "import crypto from 'crypto';\ncrypto.createCipher('aes', 'SUPERSECRET');\n");
    expect(JSON.stringify(f)).not.toContain('SUPERSECRET');
    // T16 added `confidence` to every finding. The point of this test is unchanged: only these fixed, non-source fields may exist.
    expect(Object.keys(f[0]).sort()).toEqual(['column', 'confidence', 'file', 'line', 'message', 'ruleId', 'severity']);
    expect(typeof f[0].column).toBe('number');
    expect(f[0].confidence).toBe('SAFE');
  });
  it('scans a directory, skips node_modules and dist, and counts by severity', async () => {
    const d = makeDir({
      'src/a.ts': "import crypto from 'crypto';\ncrypto.createCipher('a','b');\n",
      'node_modules/x/index.js': "require('crypto').createCipher('a','b');\n",
      'dist/a.js': "require('crypto').createCipher('a','b');\n",
    });
    const r = await detectInDir(d);
    expect(r.filesScanned).toBe(1);
    expect(r.findings.map((f) => f.file)).toEqual(['src/a.ts']);
    expect(r.countsBySeverity['must-fix']).toBe(1);
  });
});
