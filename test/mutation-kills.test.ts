import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { runRecipe } from './recipe-harness.js';
import { analyseText, detectInConfigText } from '../src/detect/index.js';
import { upgradeSupport } from '../src/kb/index.js';
import { enginesExcludeNode24 } from '../src/core/dependency-compat.js';
import { inventoryCerts } from '../src/commands/certs.js';
import { scanProject } from '../src/scanner/index.js';
import { makeDir } from './helpers.js';

function canMakeP192Cert(): boolean {
  const r = spawnSync('openssl', ['ecparam', '-name', 'prime192v1'], { encoding: 'utf8' });
  return r.status === 0;
}

describe('mutation audit kill tests (M031)', () => {
  it('M02: a local function named require is not Node require -> util.isArray is not rewritten as SAFE', () => {
    const r = runRecipe('nexus.util-is-array', 'a.js', "function require(x) { return {}; }\nconst util = require('util');\nutil.isArray(a);\n");
    expect(r.sites.filter((s) => s.confidence === 'SAFE')).toEqual([]);
    expect(r.edits).toBe(0);
  });

  it('M07: assignment to fs.F_OK is not rewritten', () => {
    const src = "import fs from 'fs';\nfs.F_OK = 1;\n";
    const r = runRecipe('nexus.fs-access-constants', 'a.mjs', src);
    expect(r.text).toBe(src);
  });

  it('M08: shorthand { assert } dynamic import option is left unchanged', () => {
    const src = "const assert = { type: 'json' };\nconst d = await import('./d.json', { assert });\n";
    const r = runRecipe('nexus.import-assertions-to-attributes', 'a.mjs', src);
    expect(r.text).toBe(src);
  });

  it('M09: a let alias of util that is reassigned is not trusted', () => {
    const src = "const util = require('util');\nlet u = util;\nu = { isArray() { return 1; } };\nu.isArray(1);\n";
    const r = runRecipe('nexus.util-is-array', 'a.js', src);
    expect(r.text).toBe(src);
  });

  it('M12: dns.lookup family 10 is an invalid family (NX-R032)', () => {
    const f = analyseText('a.js', "const dns = require('dns');\ndns.lookup('h', { family: 10 }, cb);\n").findings.filter((x) => x.ruleId === 'NX-R032');
    expect(f.length).toBe(1);
  });

  it('M22: odd majors 15, 17, 19, 21, 23 are supported source majors for 24', () => {
    for (const major of [15, 17, 19, 21, 23]) {
      expect(upgradeSupport(major, 24).supported).toBe(true);
    }
  });

  it.skipIf(!canMakeP192Cert())('M23: a 192-bit EC certificate is flagged weak (< 224 bits)', async () => {
    const dir = makeDir({});
    const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime192v1', '-keyout', 'k.pem', '-out', 'c.crt', '-days', '30', '-nodes', '-subj', '/CN=Synthetic'], { cwd: dir, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const report = await inventoryCerts(dir);
    expect(path.basename(report.certificates[0]!.file)).toBe('c.crt');
    expect(report.certificates[0]).toMatchObject({ keyType: 'ec', bits: 192, weak: true });
  });

  it('M24: scanner packageManager precedence prefers pnpm > yarn > npm when multiple lockfiles exist', async () => {
    const allThree = await scanProject(makeDir({ 'package.json': '{}', 'pnpm-lock.yaml': 'lockfileVersion: 9\n', 'yarn.lock': '', 'package-lock.json': '{}' }));
    expect(allThree.packageManager).toBe('pnpm');
    const yarnNpm = await scanProject(makeDir({ 'package.json': '{}', 'yarn.lock': '', 'package-lock.json': '{}' }));
    expect(yarnNpm.packageManager).toBe('yarn');
    const npmOnly = await scanProject(makeDir({ 'package.json': '{}', 'package-lock.json': '{}' }));
    expect(npmOnly.packageManager).toBe('npm');
  });

  it('M25: a class named Promise declared in the file is not the global Promise (NX-R034)', () => {
    const f = analyseText('a.js', 'class Promise { constructor(f) {} }\nnew Promise(async () => {});\n').findings.filter((x) => x.ruleId === 'NX-R034');
    expect(f).toEqual([]);
  });

  it('M30: execFile(file, args, callbackVariable) is not UNPROVEN', () => {
    const a = analyseText('a.js', "const { execFile } = require('child_process');\nconst cb = () => {};\nexecFile('ls', ['-l'], cb);\n");
    expect(a.unproven).toEqual([]);
  });

  it('M34: FROM centos:6 is flagged for glibc floor (NX-R047)', () => {
    expect(detectInConfigText('Dockerfile', 'FROM centos:6\n').filter((f) => f.ruleId === 'NX-R047').length).toBe(1);
  });

  it('M35: engines >=24.5.0 does not exclude Node 24', () => {
    expect(enginesExcludeNode24('>=24.5.0')).toBe(false);
  });
});
