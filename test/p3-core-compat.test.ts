import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import * as compat from '../src/core/p3-compat.js';
import type { FileStatus, Coverage, Confidence, Verdict, LockRead } from '../src/core/p3-compat.js';
import { newAnalysisProject } from '../src/core/project.js';
import { NEXUS_VERSION as UPSTREAM_VERSION } from '../src/core/version.js';
import { makeDir } from './helpers.js';
import { fixturePath, makeServiceCopy, REPO_ROOT } from './phase3-helpers.js';

// T40: the single re-export file. Each name Phase 3 imports must resolve, have the expected arity and work on a tiny input.
// If this test fails after an upstream change, fix src/core/p3-compat.ts (an adapter), never the upstream file.
const EXPECTED_ARITY: Record<string, number> = {
  buildCoverage: 2, decideVerdict: 1, readSourceFile: 1, listSourceFiles: 1, listMatching: 3, resolveExpression: 1, resolveIdentifier: 1,
  staticString: 1, findUnproven: 2, readLockfile: 1, isInside: 2, countByConfidence: 1, weaker: 2,
};

describe('p3-compat: every re-export resolves', () => {
  for (const [name, arity] of Object.entries(EXPECTED_ARITY)) {
    it(`${name} is a function with ${arity} required parameter(s)`, () => {
      const fn = (compat as Record<string, unknown>)[name];
      expect(typeof fn).toBe('function');
      expect((fn as (...a: unknown[]) => unknown).length).toBe(arity);
    });
  }
  it('constants: NEXUS_VERSION, SOURCE_IGNORE, SOURCE_GLOB, MAX_FILE_BYTES, CONFIDENCE_ORDER', () => {
    expect(compat.NEXUS_VERSION).toBe(UPSTREAM_VERSION);
    expect(compat.NEXUS_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(compat.SOURCE_IGNORE).toEqual(expect.arrayContaining(['**/node_modules/**', '**/dist/**', '**/.git/**']));
    expect(compat.SOURCE_GLOB[0]).toContain('{js,cjs,mjs,jsx,ts,cts,mts,tsx}');
    expect(compat.MAX_FILE_BYTES).toBe(2 * 1024 * 1024);
    expect(compat.CONFIDENCE_ORDER).toEqual(['SAFE', 'REVIEW', 'UNPROVEN']);
  });
  it('the module exports exactly the documented value names (a new upstream name is not leaked by accident)', () => {
    expect(Object.keys(compat).sort()).toEqual([
      'CONFIDENCE_ORDER', 'MAX_FILE_BYTES', 'NEXUS_VERSION', 'SOURCE_GLOB', 'SOURCE_IGNORE', 'buildCoverage', 'countByConfidence', 'decideVerdict', 'findUnproven', 'isInside',
      'listMatching', 'listSourceFiles', 'readLockfile', 'readSourceFile', 'resolveExpression', 'resolveIdentifier', 'staticString', 'weaker',
    ]);
  });
  it('the types resolve (compile-time check, runtime no-op)', () => {
    const fs: FileStatus = { file: 'a.js', status: 'ok' };
    const c: Confidence = 'SAFE';
    const v: Verdict = 'CLEAN';
    const cov: Coverage | null = null;
    const lock: LockRead | null = null;
    expect([fs.status, c, v, cov, lock]).toEqual(['ok', 'SAFE', 'CLEAN', null, null]);
  });
});

describe('p3-compat: behaviour on tiny inputs', () => {
  it('buildCoverage and decideVerdict', () => {
    const cov = compat.buildCoverage([{ confidence: 'SAFE' }, { confidence: 'REVIEW' }, { confidence: 'UNPROVEN' }], { total: 3, analysed: 3, skipped: 0, errored: 0 });
    expect(cov).toMatchObject({ resolved: 2, total: 3, ratio: 0.6667, byConfidence: { SAFE: 1, REVIEW: 1, UNPROVEN: 1 } });
    expect(compat.buildCoverage([], { total: 0, analysed: 0, skipped: 0, errored: 0 }).ratio).toBe(1);
    expect(compat.decideVerdict({ resolvedFindings: 0, unproven: 0, skipped: 0, errored: 0 })).toEqual({ verdict: 'CLEAN', complete: true });
    expect(compat.decideVerdict({ resolvedFindings: 0, unproven: 1, skipped: 0, errored: 0 })).toEqual({ verdict: 'INCONCLUSIVE', complete: false });
    expect(compat.decideVerdict({ resolvedFindings: 2, unproven: 0, skipped: 0, errored: 0 })).toEqual({ verdict: 'FINDINGS', complete: true });
    expect(compat.decideVerdict({ resolvedFindings: 0, unproven: 0, skipped: 1, errored: 0 }).verdict).toBe('INCONCLUSIVE');
  });
  it('isInside', () => {
    expect(compat.isInside('/a/b', '/a/b/c')).toBe(true);
    expect(compat.isInside('/a/b', '/a/b')).toBe(true);
    expect(compat.isInside('/a/b', '/a/bc')).toBe(false);
    expect(compat.isInside('/a/b', '/a')).toBe(false);
  });
  it('listSourceFiles lists source files, sorted, and ignores node_modules, dist, d.ts', async () => {
    const dir = makeDir({ 'b.js': '', 'a.ts': '', 'node_modules/x/i.js': '', 'dist/o.js': '', 'types.d.ts': '', 'sub/c.mjs': '', 'README.md': '' });
    expect(await compat.listSourceFiles(dir)).toEqual(['a.ts', 'b.js', 'sub/c.mjs']);
  });
  it('listMatching includes dotfiles', async () => {
    const dir = makeDir({ '.env.example': '', 'a.txt': '' });
    expect(await compat.listMatching(dir, ['**/.env*'], [])).toEqual(['.env.example']);
  });
  it('readSourceFile: text, BOM split off, invalid UTF-8 skipped', () => {
    const dir = makeDir({ 'a.js': 'const a = 1;\n' });
    const ok = compat.readSourceFile(path.join(dir, 'a.js'));
    expect(ok).toMatchObject({ status: 'ok', text: 'const a = 1;\n', bom: false });
    const bomDir = makeDir({ 'b.js': '\uFEFFx\r\n' });
    expect(compat.readSourceFile(path.join(bomDir, 'b.js'))).toMatchObject({ status: 'ok', text: 'x\r\n', bom: true });
    const badDir = makeDir({});
    const bad = path.join(badDir, 'c.js');
    writeFileSync(bad, Buffer.from([0xff, 0xfe, 0x41]));
    expect(compat.readSourceFile(bad)).toEqual({ status: 'skipped', reason: 'not valid UTF-8' });
  });
  it('staticString: string and no-substitution template literals only', () => {
    const sf = newAnalysisProject().createSourceFile('/x.js', "const a = 'p'; const b = `q`; const c = `${a}`; const d = 5;", { overwrite: true });
    const inits = sf.getVariableDeclarations().map((d) => d.getInitializer());
    expect(inits.map((n) => compat.staticString(n))).toEqual(['p', 'q', null, null]);
    expect(compat.staticString(undefined)).toBeNull();
  });
  it('resolveExpression proves a require binding to a Node module and a local to local', () => {
    const sf = newAnalysisProject().createSourceFile('/x.js', "const fs = require('node:fs');\nfunction f(local) { return [fs.readFileSync, local.x]; }\n", { overwrite: true });
    const accesses = sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).filter((n) => Node.isPropertyAccessExpression(n));
    const fsRead = accesses.find((n) => n.getText() === 'fs.readFileSync')!;
    const r = compat.resolveExpression(fsRead);
    expect(r).toMatchObject({ kind: 'module', ref: { module: 'fs', imported: 'readFileSync', how: 'require' } });
    expect(compat.resolveExpression(accesses.find((n) => n.getText() === 'local.x')!).kind).toBe('local');
  });
  it('resolveIdentifier on an undeclared name is a global', () => {
    const sf = newAnalysisProject().createSourceFile('/x.js', 'foo();', { overwrite: true });
    const id = sf.getFirstDescendantByKindOrThrow(SyntaxKind.Identifier);
    expect(compat.resolveIdentifier(id)).toEqual({ kind: 'global', name: 'foo' });
  });
  it('findUnproven reports a computed require', () => {
    const sf = newAnalysisProject().createSourceFile('/x.js', "const m = require(name);\n", { overwrite: true });
    const r = compat.findUnproven(sf, { dynamicLoads: true, candidate: () => true });
    expect(r.map((x) => x.reason)).toEqual(['dynamic-require']);
    expect(compat.findUnproven(sf, { dynamicLoads: false, candidate: () => true })).toEqual([]);
  });
  it('readLockfile: version 3 direct set, version 1 partial with direct null, a missing file throws', () => {
    const v3 = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { a: '1' } }, 'node_modules/a': { version: '1.0.0', engines: { node: '>=14' } } } }) });
    const r3 = compat.readLockfile(v3);
    expect(r3).toMatchObject({ lockfileVersion: 3, partial: false });
    expect([...r3.direct!]).toEqual(['a']);
    expect(r3.packages[0]).toMatchObject({ name: 'a', version: '1.0.0', enginesNode: '>=14' });
    const r1 = compat.readLockfile(fixturePath('node14-lockfile-v1'));
    expect(r1).toMatchObject({ lockfileVersion: 1, partial: true, direct: null });
    expect(r1.packages.length).toBeGreaterThan(0);
    expect(() => compat.readLockfile(makeDir({}))).toThrow(/package-lock.json was not found/);
  });
  it('readLockfile works on a materialized copy of the lockfile-v1 fixture without touching .npmrc content', () => {
    const dir = makeServiceCopy('node14-lockfile-v1');
    expect(compat.readLockfile(dir).lockfileVersion).toBe(1);
  });
  it('FileStatus is the upstream shape {file, status, reason?}', () => {
    const list: FileStatus[] = [{ file: 'a.js', status: 'ok' }, { file: 'b.js', status: 'skipped', reason: 'symbolic link' }, { file: 'c.js', status: 'error', reason: 'x' }];
    expect(list.map((f) => f.status)).toEqual(['ok', 'skipped', 'error']);
  });
  it('every Phase 3 source file imports upstream core modules only through p3-compat (guard for later workers)', () => {
    const UPSTREAM = ['binding', 'files', 'lockfile', 'confidence', 'version', 'inside'];
    const offenders: string[] = [];
    for (const rel of ['src/core/canonical.ts', 'src/core/hashchain.ts', 'src/core/egress.ts', 'src/core/safe-out.ts', 'src/core/json-locate.ts', 'src/core/roles.ts', 'src/cli/context.ts']) {
      const text = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const m of text.matchAll(/from '(\.[^']*)'/g)) {
        const base = m[1]!.replace(/^.*\//, '').replace(/\.js$/, '');
        if (UPSTREAM.includes(base)) offenders.push(`${rel} imports ${m[1]}`);
      }
    }
    // safe-out.ts uses isInside from inside.ts (small, stable): allowed, listed here on purpose
    expect(offenders).toEqual(['src/core/safe-out.ts imports ./inside.js']);
  });
});
