import { describe, it, expect } from 'vitest';
import { analyseText } from '../src/detect/index.js';
import { ALL_RULES } from '../src/detect/rules.js';
import { loadKnowledgeBase } from '../src/kb/index.js';

const hits = (src: string, file = 'a.js') => analyseText(file, src).findings.map((f) => `${f.ruleId}:${f.confidence}`);
const unproven = (src: string, file = 'a.js') => analyseText(file, src).unproven.map((u) => u.reason);

describe('NX-R012 Buffer() and new Buffer() (DEP0005, detect only)', () => {
  it('finds the global constructor calls and caps them at REVIEW (no replacement is chosen)', () => {
    expect(hits("const a = new Buffer(10);\nconst b = Buffer('x');\n")).toEqual(['NX-R012:REVIEW', 'NX-R012:REVIEW']);
  });
  it('finds Buffer imported from buffer or taken from require', () => {
    expect(hits("import { Buffer } from 'node:buffer';\nnew Buffer(1);\n", 'a.mjs')).toEqual(['NX-R012:REVIEW']);
    expect(hits("const { Buffer } = require('buffer');\nnew Buffer(1);\n")).toEqual(['NX-R012:REVIEW']);
  });
  it('NEGATIVE: Buffer.from, Buffer.alloc and a Buffer you declared yourself', () => {
    expect(hits("Buffer.from('x');\nBuffer.alloc(4);\nBuffer.isBuffer(x);\n")).toEqual([]);
    expect(hits('function Buffer(n) { this.n = n; }\nnew Buffer(1);\n')).toEqual([]);
    expect(hits('function f(Buffer) { return new Buffer(1); }\n')).toEqual([]);
  });
  it('is never rewritten: no recipe claims it', async () => {
    const { RECIPES } = await import('../src/recipes/index.js');
    expect(RECIPES.some((r) => /buffer-constructor|new-buffer/.test(r.id))).toBe(false);
  });
});

describe('NX-R013 process.binding (DEP0111, detect only)', () => {
  it('finds the call and does not evaluate the binding name', () => {
    expect(hits("process.binding('fs');\n")).toEqual(['NX-R013:REVIEW']);
    expect(hits("process['binding']('util');\n")).toEqual(['NX-R013:REVIEW']);
  });
  it('NEGATIVE: a local process object and other process members', () => {
    expect(hits("const process = { binding() {} };\nprocess.binding('x');\n")).toEqual([]);
    expect(hits('process.cwd();\nprocess.env.X;\n')).toEqual([]);
  });
});

describe('NX-R014 fs.rmdir recursive (DEP0147)', () => {
  it.each([
    "fs.rmdir(p, { recursive: true }, cb);",
    "fs.rmdirSync(p, { recursive: true });",
    "fs.promises.rmdir(p, { recursive: true });",
  ])('hits %s', (call) => {
    expect(hits(`import fs from 'fs';\n${call}\n`, 'a.mjs')).toEqual(['NX-R014:SAFE']);
  });
  it('hits a named import and a destructured require', () => {
    expect(hits("import { rmdir } from 'fs/promises';\nrmdir(p, { recursive: true });\n", 'a.mjs')).toEqual(['NX-R014:SAFE']);
    expect(hits("const { rmdirSync } = require('node:fs');\nrmdirSync(p, { recursive: true });\n")).toEqual(['NX-R014:SAFE']);
  });
  it('NEGATIVE: no recursive option, recursive: false (confirmed no DEP0147 on Node 24), a callback, rm, and a local fs object', () => {
    expect(hits("import fs from 'fs';\nfs.rmdir(p, cb);\nfs.rmdirSync(p);\nfs.rmdirSync(p, {});\nfs.rmdirSync(p, { recursive: false });\nfs.rm(p, { recursive: true });\n", 'a.mjs')).toEqual([]);
    expect(hits("const fs = { rmdirSync() {} };\nfs.rmdirSync(p, { recursive: true });\n")).toEqual([]);
  });
  it('an options variable cannot be read: UNPROVEN, so the scan is never CLEAN on it', () => {
    expect(unproven("import fs from 'fs';\nfs.rmdirSync(p, opts);\n", 'a.mjs')).toEqual(['unknown-arguments']);
    expect(unproven("import fs from 'fs';\nfs.rmdirSync(p, { ...o });\n", 'a.mjs')).toEqual(['unknown-arguments']);
  });
});

describe('NX-R015 spawn and execFile with args and shell (DEP0190)', () => {
  it('hits an args array with shell: true', () => {
    expect(hits("import { spawn } from 'child_process';\nspawn('ls', ['-l'], { shell: true });\n", 'a.mjs')).toEqual(['NX-R015:SAFE']);
    expect(hits("const cp = require('child_process');\ncp.execFile('ls', ['-l'], { shell: '/bin/sh' }, cb);\n")).toEqual(['NX-R015:SAFE']);
  });
  it('an args value that is not an array literal is REVIEW', () => {
    expect(hits("import { execFile } from 'child_process';\nexecFile('ls', args, { shell: true }, cb);\n", 'a.mjs')).toEqual(['NX-R015:REVIEW']);
  });
  it('NEGATIVE: shell false or absent, no args array, a callback in place of options, other functions', () => {
    const pre = "import { spawn, execFile, exec, spawnSync } from 'child_process';\n";
    for (const call of ["spawn('ls', ['-l'], { shell: false });", "spawn('ls', ['-l']);", "spawn('ls', { shell: true });", "execFile('ls', args, cb);", "exec('ls -l', { shell: true });", "spawnSync('ls', ['-l'], { shell: true });"]) {
      expect(hits(pre + call + '\n', 'a.mjs'), call).toEqual([]);
    }
  });
  it('options passed as a variable are UNPROVEN', () => {
    expect(unproven("import { spawn } from 'child_process';\nspawn('ls', ['-l'], opts);\n", 'a.mjs')).toEqual(['unknown-arguments']);
  });
});

describe('T21 rule metadata and knowledge base', () => {
  const kb = loadKnowledgeBase();
  it('every rule carries a confidence and at least one limitation', () => {
    for (const r of ALL_RULES) {
      expect(['SAFE', 'REVIEW', 'UNPROVEN'], r.id).toContain(r.confidence);
      expect(r.limitations.length, r.id).toBeGreaterThan(0);
    }
  });
  it('each new rule has a verified knowledge-base entry that names it', () => {
    for (const id of ['NX-R012', 'NX-R013', 'NX-R014', 'NX-R015']) {
      const entries = kb.entries.filter((e) => e.detectRuleIds.includes(id));
      expect(entries.length, id).toBeGreaterThan(0);
      expect(entries.every((e) => e.evidence === 'verified'), id).toBe(true);
    }
  });
  it('DEP0111 is not overstated: the entry says the deprecations page lists it as documentation-only', () => {
    expect(kb.entries.find((e) => e.id === 'KB-033')!.action).toMatch(/documentation-only/);
  });
  it('DEP0147 is not a must-fix for a Node 24 target and ends in 25', () => {
    const e = kb.entries.find((x) => x.id === 'KB-035')!;
    expect(e.introducedIn).toBe(25);
    expect(e.classification).toBe('requires-testing');
  });
});
