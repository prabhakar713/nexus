import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveOut, SafeOutError, type SafeOutCode } from '../src/core/safe-out.js';
import { diffSnapshots, snapshotTree, tempDir } from './phase3-helpers.js';

// T40 (C-04): resolveOut refusals; it never writes.
const refusal = (fn: () => unknown): SafeOutCode | null => { try { fn(); return null; } catch (e) { if (e instanceof SafeOutError) return e.code; throw e; } };

describe('resolveOut', () => {
  it('returns the absolute path of a new file in an existing folder outside the projects', () => {
    const project = tempDir('nx-p3-prj-');
    const out = tempDir('nx-p3-out-');
    expect(resolveOut(path.join(out, 'inv.json'), { projectDirs: [project] })).toBe(path.join(out, 'inv.json'));
  });
  it('resolves a relative path against cwd (option) and normalises ..', () => {
    const out = tempDir('nx-p3-out-');
    expect(resolveOut('x/../inv.json', { projectDirs: [], cwd: out })).toBe(path.join(out, 'inv.json'));
  });
  it('OUT_INSIDE_PROJECT: inside the project, in a sub folder, the project itself, via .., and for a folder that does not exist yet', () => {
    const project = tempDir('nx-p3-prj-');
    for (const p of [path.join(project, 'inv.json'), path.join(project, 'a', 'b', 'inv.json'), project, path.join(project, 'x', '..', 'inv.json'), path.join(project, 'nope', 'deeper', 'f.json')]) {
      expect(refusal(() => resolveOut(p, { projectDirs: [project], allowMissingParent: true })), p).toBe('OUT_INSIDE_PROJECT');
    }
  });
  it('OUT_INSIDE_PROJECT through a symbolic link that points into the project', () => {
    const project = tempDir('nx-p3-prj-');
    const out = tempDir('nx-p3-out-');
    mkdirSync(path.join(project, 'real'));
    symlinkSync(path.join(project, 'real'), path.join(out, 'link'));
    expect(refusal(() => resolveOut(path.join(out, 'link', 'inv.json'), { projectDirs: [project] }))).toBe('OUT_INSIDE_PROJECT');
  });
  it('every one of several projects is checked; a sibling folder with a similar name is outside', () => {
    const base = tempDir('nx-p3-');
    const a = path.join(base, 'svc-a'); const b = path.join(base, 'svc-b'); const near = path.join(base, 'svc-a-evidence');
    for (const d of [a, b, near]) mkdirSync(d);
    expect(refusal(() => resolveOut(path.join(b, 'o.json'), { projectDirs: [a, b] }))).toBe('OUT_INSIDE_PROJECT');
    expect(resolveOut(path.join(near, 'o.json'), { projectDirs: [a, b] })).toBe(path.join(near, 'o.json'));
  });
  it('OUT_EXISTS for an existing file unless overwrite; OUT_IS_DIRECTORY for a directory', () => {
    const out = tempDir('nx-p3-out-');
    const f = path.join(out, 'inv.json');
    writeFileSync(f, 'x');
    expect(refusal(() => resolveOut(f, { projectDirs: [] }))).toBe('OUT_EXISTS');
    expect(resolveOut(f, { projectDirs: [], overwrite: true })).toBe(f);
    expect(refusal(() => resolveOut(out, { projectDirs: [], overwrite: true }))).toBe('OUT_IS_DIRECTORY');
  });
  it('OUT_PARENT_MISSING unless allowMissingParent (then nothing is created)', () => {
    const out = tempDir('nx-p3-out-');
    const f = path.join(out, 'new', 'inv.json');
    expect(refusal(() => resolveOut(f, { projectDirs: [] }))).toBe('OUT_PARENT_MISSING');
    expect(resolveOut(f, { projectDirs: [], allowMissingParent: true })).toBe(f);
    expect(existsSync(path.join(out, 'new'))).toBe(false);
  });
  it('OUT_PARENT_NOT_DIRECTORY when the parent is a file', () => {
    const out = tempDir('nx-p3-out-');
    writeFileSync(path.join(out, 'afile'), 'x');
    expect(refusal(() => resolveOut(path.join(out, 'afile', 'inv.json'), { projectDirs: [] }))).toBe('OUT_PARENT_NOT_DIRECTORY');
  });
  it('OUT_EMPTY for an empty, blank or NUL path', () => {
    for (const p of ['', '   ', 'a\0b']) expect(refusal(() => resolveOut(p, { projectDirs: [] })), JSON.stringify(p)).toBe('OUT_EMPTY');
  });
  it('OUT_SYMLINK when the target itself is a symbolic link (even to a good place)', () => {
    const out = tempDir('nx-p3-out-');
    writeFileSync(path.join(out, 'real.json'), 'x');
    symlinkSync(path.join(out, 'real.json'), path.join(out, 'link.json'));
    expect(refusal(() => resolveOut(path.join(out, 'link.json'), { projectDirs: [], overwrite: true }))).toBe('OUT_SYMLINK');
  });
  describe('kind "dir" (evidence and memory folders)', () => {
    it('accepts a new folder and an existing folder; refuses an existing file', () => {
      const base = tempDir('nx-p3-');
      mkdirSync(path.join(base, 'ev'));
      writeFileSync(path.join(base, 'f'), 'x');
      expect(resolveOut(path.join(base, 'ev'), { projectDirs: [], kind: 'dir' })).toBe(path.join(base, 'ev'));
      expect(resolveOut(path.join(base, 'new-ev'), { projectDirs: [], kind: 'dir' })).toBe(path.join(base, 'new-ev'));
      expect(refusal(() => resolveOut(path.join(base, 'f'), { projectDirs: [], kind: 'dir' }))).toBe('OUT_NOT_DIRECTORY');
    });
    it('refuses a folder inside a project and a folder that contains a project', () => {
      const base = tempDir('nx-p3-');
      const project = path.join(base, 'services', 'svc');
      mkdirSync(project, { recursive: true });
      expect(refusal(() => resolveOut(path.join(project, 'evidence'), { projectDirs: [project], kind: 'dir' }))).toBe('OUT_INSIDE_PROJECT');
      expect(refusal(() => resolveOut(base, { projectDirs: [project], kind: 'dir' }))).toBe('OUT_CONTAINS_PROJECT');
      expect(refusal(() => resolveOut(path.join(base, 'services'), { projectDirs: [project], kind: 'dir' }))).toBe('OUT_CONTAINS_PROJECT');
    });
  });
  it('never writes: the output folder and the project are byte-identical after every call, success or refusal', () => {
    const project = tempDir('nx-p3-prj-');
    writeFileSync(path.join(project, 'package.json'), '{}');
    const out = tempDir('nx-p3-out-');
    const before = [snapshotTree(project), snapshotTree(out)];
    for (const p of [path.join(project, 'x.json'), path.join(out, 'ok.json'), path.join(out, 'missing', 'ok.json')]) {
      try { resolveOut(p, { projectDirs: [project], allowMissingParent: true }); } catch { /* refusals are expected */ }
    }
    expect([diffSnapshots(before[0]!, snapshotTree(project)), diffSnapshots(before[1]!, snapshotTree(out))]).toEqual([[], []]);
  });
  it('OUT_SENSITIVE for a startup folder, a shell file, an SSH file, a reserved device name, and a colon stream', () => {
    const out = tempDir('nx-p3-out-');
    const project = tempDir('nx-p3-prj-');
    const refused = [
      '~/Library/LaunchAgents',
      '~/Library/LaunchDaemons/com.example.plist',
      '~/.bashrc',
      '~/.ssh/authorized_keys',
      'CON',
      'NUL.txt',
      path.join(out, 'report.json:stream'),
      'C:\\Users\\someone\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\nexus.cmd',
    ];
    for (const p of refused) {
      expect(refusal(() => resolveOut(p, { projectDirs: [project], allowMissingParent: true, cwd: out })), p).toBe('OUT_SENSITIVE');
    }
    expect(resolveOut(path.join(out, 'inv.json'), { projectDirs: [project] })).toBe(path.join(out, 'inv.json'));
    const link = path.join(out, 'link.json');
    symlinkSync(path.join(out, 'inv.json'), link);
    expect(refusal(() => resolveOut(link, { projectDirs: [], overwrite: true }))).toBe('OUT_SYMLINK');
  });
  it('works for paths with spaces and non-ASCII letters', () => {
    const out = tempDir('nx-p3-', 'my out \u00e9');
    expect(resolveOut(path.join(out, 'r\u00e9sultat 1.json'), { projectDirs: [] })).toBe(path.join(out, 'r\u00e9sultat 1.json'));
  });
});
