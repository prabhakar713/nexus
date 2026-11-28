import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';

const run = harness('nexus.util-is-buffer');

describe('util.isBuffer -> Buffer.isBuffer (T28)', () => {
  it('ESM default import', () => {
    const r = run('a.mjs', "import util from 'node:util';\nif (util.isBuffer(x)) { y(); }\n");
    expect(r.text).toBe("import util from 'node:util';\nif (Buffer.isBuffer(x)) { y(); }\n");
    expect(r.edits).toBe(1);
  });
  it('CommonJS require, and as a value (same function)', () => {
    expect(run('a.js', "const util = require('util');\nconst ok = xs.filter(util.isBuffer);\n").text).toContain('xs.filter(Buffer.isBuffer)');
  });
  it('named import call drops the unused specifier', () => {
    expect(run('a.ts', "import { isBuffer, inspect } from 'util';\nisBuffer(v); inspect(v);\n").text).toBe("import { inspect } from 'util';\nBuffer.isBuffer(v); inspect(v);\n");
  });
  it('named import used as a value is REVIEW and unchanged', () => {
    const src = "import { isBuffer } from 'util';\nxs.filter(isBuffer);\n";
    const r = run('a.ts', src);
    expect(r.text).toBe(src); expect(r.edits).toBe(0);
  });
  it('a file that declares its own Buffer is REVIEW', () => {
    const src = "const util = require('util');\nfunction Buffer() {}\nutil.isBuffer(1);\n";
    expect(run('a.js', src).text).toBe(src);
  });
  it('destructured require and util["isBuffer"] are REVIEW', () => {
    const src = "const { isBuffer } = require('util');\nconst util = require('util');\nisBuffer(1); util['isBuffer'](2);\n";
    const r = run('a.js', src);
    expect(r.text).toBe(src);
  });
  it('an assignment target is not rewritten', () => {
    const src = "const util = require('util');\nutil.isBuffer = () => true;\n";
    expect(run('a.js', src).text).toBe(src);
  });
  it('a direct require().isBuffer call is REVIEW', () => {
    const src = "require('util').isBuffer(x);\n";
    expect(run('a.js', src).text).toBe(src);
  });
  it('preserves CRLF and a leading BOM', () => {
    const r = run('a.js', "\uFEFFconst util = require('util');\r\nutil.isBuffer(a);\r\n");
    expect(r.text).toBe("\uFEFFconst util = require('util');\r\nBuffer.isBuffer(a);\r\n");
  });
});
