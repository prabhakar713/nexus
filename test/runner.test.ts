import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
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
