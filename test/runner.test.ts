import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { executeRollback } from '../src/enterprise/rollback.js';
import { makeDir, makeRepo, git } from './helpers.js';

const SRC = "import util from 'util';\nexport const f = (v) => util.isArray(v);\n";
const FIXED = "import util from 'util';\nexport const f = (v) => Array.isArray(v);\n";
const R = ['nexus.util-is-array'];

describe('runRecipes', () => {
  it('dry run reports changes and writes nothing', async () => {
    const d = makeDir({ 'src/a.js': SRC });
    const r = await runRecipes(d, R, { write: false });
    expect(r.mode).toBe('dry-run'); expect(r.totalEdits).toBe(1); expect(r.changed).toEqual([{ file: 'src/a.js', edits: 1 }]);
    expect(r.patch).toBeUndefined();
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses to write outside a git repository', async () => {
    const d = makeDir({ 'a.js': SRC });
    await expect(runRecipes(d, R, { write: true })).rejects.toThrow(/not a git repository/);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses to write when the working tree has uncommitted changes', async () => {
    const d = makeRepo({ 'a.js': SRC });
    writeFileSync(path.join(d, 'wip.txt'), 'work in progress');
    await expect(runRecipes(d, R, { write: true })).rejects.toThrow(/uncommitted/);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(SRC);
  });
  it('writes in a clean repo, leaves node_modules and dist alone, and is idempotent', async () => {
    const d = makeRepo({ 'src/a.js': SRC, 'node_modules/p/i.js': SRC, 'dist/a.js': SRC, '.gitignore': '' });
    const r = await runRecipes(d, R, { write: true });
    expect(r.mode).toBe('write'); expect(r.changed.map((c) => c.file)).toEqual(['src/a.js']);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(FIXED);
    expect(readFileSync(path.join(d, 'node_modules/p/i.js'), 'utf8')).toBe(SRC);
    expect(readFileSync(path.join(d, 'dist/a.js'), 'utf8')).toBe(SRC);
    expect(git(d, 'status', '--porcelain').trim()).toBe('M src/a.js');
    git(d, 'commit', '-qam', 'migrate');
    const again = await runRecipes(d, R, { write: true });
    expect(again.totalEdits).toBe(0);
  });
  it('preserves CRLF line endings', async () => {
    const crlf = SRC.replace(/\n/g, '\r\n');
    const d = makeDir({ 'a.js': crlf });
    await runRecipes(d, R, { write: true, force: true });
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(FIXED.replace(/\n/g, '\r\n'));
  });
  it('rejects an unknown recipe before touching anything', async () => {
    const d = makeDir({ 'a.js': SRC });
    await expect(runRecipes(d, ['nope'], { write: false })).rejects.toThrow(/Unknown recipe/);
  });
  it('dry run with --diff does not write files, and the patch applies with git apply', async () => {
    const src = "import util from 'util';\n\n\t// keep   this comment\nconst   z =   1;\nexport const f = (v) => util.isArray(v);\n";
    const fixed = src.replace('util.isArray', 'Array.isArray');
    const d = makeRepo({ 'src/a.js': src, 'src/note.js': 'const keep = 1; // keep   tabs\t\n' });
    const patchFile = path.join(path.dirname(d), 'change.patch');
    const note = readFileSync(path.join(d, 'src/note.js'), 'utf8');
    const r = await runRecipes(d, R, { write: false, diff: true, patchOut: patchFile });
    expect(r.mode).toBe('dry-run');
    expect(r.totalEdits).toBe(1);
    expect(r.patch).toContain('Array.isArray');
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(src);
    expect(readFileSync(patchFile, 'utf8')).toBe(r.patch);
    execFileSync('git', ['-C', d, '-c', 'core.autocrlf=false', 'apply', patchFile], { encoding: 'utf8' });
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(fixed);
    expect(readFileSync(path.join(d, 'src/note.js'), 'utf8')).toBe(note);
  });
});

describe('rollback manifest from a successful write', () => {
  function store(dir: string): string {
    const raw = git(dir, 'rev-parse', '--git-dir').trim();
    return path.join(path.resolve(dir, raw), 'nexus-rollback');
  }

  it('dry run writes no manifest', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    const r = await runRecipes(d, R, { write: false });
    expect(r.rollbackManifest).toBeUndefined();
    expect(existsSync(store(d))).toBe(false);
  });

  it('a successful write stores a manifest outside the working tree and nexus rollback restores the bytes', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    const r = await runRecipes(d, R, { write: true });
    expect(r.rollbackManifest).toBeTruthy();
    expect(r.rollbackManifest!.startsWith(store(d))).toBe(true);
    expect(git(d, 'status', '--porcelain').trim()).toBe('M src/a.js');
    const back = executeRollback(r.rollbackManifest!, { projectDir: d });
    expect(back.errors).toEqual([]);
    expect(back.restored).toEqual(['src/a.js']);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });

  it('a failed write does not publish a manifest', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    const r = await runRecipes(d, R, { write: true, afterFile: () => { throw new Error('disk full'); } });
    expect(r.rolledBack).toBe(true);
    expect(r.rollbackManifest).toBeUndefined();
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
    expect(existsSync(store(d))).toBe(false);
  });

  it('leaves a file a developer changed after the write, unless force is set', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    const r = await runRecipes(d, R, { write: true });
    writeFileSync(path.join(d, 'src/a.js'), FIXED + '/* developer */\n');
    const skipped = executeRollback(r.rollbackManifest!, { projectDir: d });
    expect(skipped.restored).toEqual([]);
    expect(skipped.skippedDeveloperModified).toEqual(['src/a.js']);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toContain('developer');
    const forced = executeRollback(r.rollbackManifest!, { force: true, projectDir: d });
    expect(forced.restored).toEqual(['src/a.js']);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });

  it('a forced write outside git stores the manifest beside the project', async () => {
    const d = makeDir({ 'a.js': SRC });
    const r = await runRecipes(d, R, { write: true, force: true });
    expect(r.rollbackManifest).toBeTruthy();
    expect(path.resolve(r.rollbackManifest!).startsWith(d + path.sep)).toBe(false);
    expect(readdirSync(path.dirname(r.rollbackManifest!)).some((n) => n.startsWith('rollback-'))).toBe(true);
    executeRollback(r.rollbackManifest!, { projectDir: d });
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(SRC);
  });
});
