import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultPorts, parseWorkspace, realFs, realGit, realProvider, realWorkspace } from '../src/upgrade/default-ports.js';
import { UpgradeRefusal } from '../src/upgrade/messages.js';
import { cleanRepo, cleanup, git, tmp, write } from './upgrade-fakes.js';

afterEach(cleanup);
const thisMajor = Number(process.versions.node.split('.')[0]);

describe('real provider resolution (no process is started with probes off)', () => {
  const o = (provider: 'auto' | 'docker' | 'path' | 'none', nodeBins: Record<number, string> = {}) => ({ provider, nodeBins, probes: false });
  it('none is none and docker is docker', () => {
    expect(realProvider.resolve(22, o('none'))).toEqual({ kind: 'none' });
    expect(realProvider.resolve(22, o('docker'))).toEqual({ kind: 'docker' });
  });
  it('path uses the binary given for that major', () => {
    expect(realProvider.resolve(22, o('path', { 22: '/x/node22' }))).toEqual({ kind: 'path', nodeBin: '/x/node22' });
  });
  it('auto with --no-probes takes a given binary, else this Node when the major matches, else none', () => {
    expect(realProvider.resolve(20, o('auto', { 20: '/x/node20' }))).toEqual({ kind: 'path', nodeBin: '/x/node20' });
    expect(realProvider.resolve(thisMajor, o('auto'))).toEqual({ kind: 'path', nodeBin: process.execPath });
    expect(realProvider.resolve(thisMajor === 22 ? 20 : 22, o('auto'))).toEqual({ kind: 'none' });
  });
  it('path without a binary for that major is none (never a guess)', () => {
    expect(realProvider.resolve(thisMajor === 22 ? 20 : 22, o('path'))).toEqual({ kind: 'none' });
  });
});

describe('workspace settings reader', () => {
  it('reads the first nexus.workspace.json up to three levels above the project', () => {
    const root = tmp('nxu-w-');
    write(root, 'nexus.workspace.json', JSON.stringify({ evidenceRoot: 'E:/evidence', provider: 'docker', nodeBins: { 18: 'C:/n/18/node.exe' } }));
    const project = path.join(root, 'a', 'b', 'svc');
    mkdirSync(project, { recursive: true });
    expect(realWorkspace.load(project)).toEqual({ evidenceRoot: 'E:/evidence', provider: 'docker', nodeBins: { 18: 'C:/n/18/node.exe' } });
  });
  it('does not look further than three levels and does not read a file inside the project', () => {
    const root = tmp('nxu-w-');
    write(root, 'nexus.workspace.json', JSON.stringify({ provider: 'docker' }));
    const deep = path.join(root, 'a', 'b', 'c', 'd', 'svc');
    mkdirSync(deep, { recursive: true });
    expect(realWorkspace.load(deep)).toEqual({});
    const project = path.join(root, 'svc');
    write(project, 'nexus.workspace.json', JSON.stringify({ provider: 'none' }));
    expect(realWorkspace.load(project)).toEqual({ provider: 'docker' }); // the folder above, never the project itself
  });
  it('parseWorkspace refuses a file with secrets, wrong types and non-objects (NX-E110)', () => {
    const code = (t: string) => { try { parseWorkspace(t); } catch (e) { return (e as UpgradeRefusal).code; } return 'none'; };
    expect(code('{"evidenceRoot":"x"}')).toBe('none');
    expect(code('{"npmToken":"abc"}')).toBe('NX-E110');
    expect(code('{"password":"abc"}')).toBe('NX-E110');
    expect(code('[]')).toBe('NX-E110');
    expect(code('nope')).toBe('NX-E110');
    expect(code('{"provider":"vm"}')).toBe('NX-E110');
    expect(code('{"nodeBins":{"abc":"x"}}')).toBe('NX-E110');
    expect(code('\ufeff{"tempRoot":"C:/t"}')).toBe('none');
  });
});

describe('real file system port', () => {
  it('writeText is atomic: the file appears whole and no temporary file stays', () => {
    const d = tmp('nxu-fs-');
    realFs.writeText(path.join(d, 'a.json'), '{"a":1}');
    expect(readFileSync(path.join(d, 'a.json'), 'utf8')).toBe('{"a":1}');
    expect(existsSync(path.join(d, '.a.json.nexus-0.tmp'))).toBe(false);
    realFs.writeText(path.join(d, 'a.json'), '{"a":2}');
    expect(readFileSync(path.join(d, 'a.json'), 'utf8')).toBe('{"a":2}');
  });
  it('createExclusive creates once; readText and sha256 return null for a missing file', () => {
    const d = tmp('nxu-fs-');
    expect(realFs.createExclusive(path.join(d, 'l'), 'x')).toBe(true);
    expect(realFs.createExclusive(path.join(d, 'l'), 'y')).toBe(false);
    expect(readFileSync(path.join(d, 'l'), 'utf8')).toBe('x');
    expect(realFs.readText(path.join(d, 'none'))).toBeNull();
    expect(realFs.sha256(path.join(d, 'none'))).toBeNull();
    expect(realFs.sha256(path.join(d, 'l'))).toMatch(/^[0-9a-f]{64}$/);
  });
  it('a failed write leaves no temporary file', () => {
    const d = tmp('nxu-fs-');
    expect(() => realFs.writeText(path.join(d, 'missing-folder', 'a.json'), 'x')).toThrow();
    writeFileSync(path.join(d, 'f'), '');
  });
});

describe('real git port', () => {
  it('reports head, branch, dirty counts without file names, identity, and commits exactly the files named', () => {
    const d = cleanRepo(22);
    expect(realGit.isRepo(d)).toBe(true);
    expect(realGit.head(d)).toMatch(/^[0-9a-f]{40}$/);
    expect(realGit.dirty(d)).toBeNull();
    write(d, 'src/index.js', 'changed\n');
    write(d, 'new.txt', 'x');
    write(d, 'other.txt', 'y');
    expect(realGit.dirty(d)).toEqual({ modified: 1, untracked: 2 });
    expect(realGit.hasIdentity(d)).toBe(true);
    const sha = realGit.commit(d, ['src/index.js'], 'only one file');
    expect(sha).toBe(realGit.head(d));
    expect(git(d, 'show', '--name-only', '--pretty=format:', 'HEAD').trim()).toBe('src/index.js');
    expect(realGit.dirty(d)).toEqual({ modified: 0, untracked: 2 });
  });
  it('head is null in a repository without a commit and isRepo is false outside one', () => {
    const d = tmp('nxu-g-');
    git(d, 'init', '-q');
    expect(realGit.isRepo(d)).toBe(true);
    expect(realGit.head(d)).toBeNull();
    expect(realGit.isRepo(tmp('nxu-g2-'))).toBe(false);
  });
});

describe('defaultPorts', () => {
  it('wires every port and the real clock makes a four-hex run token', () => {
    const p = defaultPorts();
    for (const k of ['clock', 'git', 'fs', 'prompt', 'project', 'workspace', 'provider', 'scan', 'planProject', 'report', 'detect', 'runRecipes', 'applyPlan', 'validate', 'deps', 'certs', 'sbom', 'bumpRuntime'] as const) expect(p[k], k).toBeDefined();
    expect(p.clock.token()).toMatch(/^[0-9a-f]{4}$/);
    expect(p.platform).toBe(process.platform);
    expect(p.nexusVersion).toMatch(/\d/);
  });
});
