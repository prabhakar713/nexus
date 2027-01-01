import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { main } from '../src/cli/index.js';
import { capture, ensureCommitIdentity, git, makeDir, makeRepo } from './helpers.js';

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function track(d: string): string {
  temps.push(d);
  return d;
}

describe('nexus undo (T54 / E05)', () => {
  it('dry-run finds last nexus commit, checks clean apply, and leaves repo untouched', async () => {
    const repo = track(makeRepo({ 'src/a.js': "const util = require('util');\nconst x = util.isArray(v);\n" }));
    const runRes = await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));
    expect(runRes.code).toBe(0);
    const headBefore = git(repo, 'rev-parse', 'HEAD').trim();

    const res = await capture(() => main(['node', 'nexus', 'undo', repo]));
    expect(res.code).toBe(0);
    const out = JSON.parse(res.out);
    expect(out.mode).toBe('dry-run');
    expect(out.targetCommit).toBe(headBefore);
    expect(out.subject).toMatch(/^nexus:/);
    expect(out.canApplyCleanly).toBe(true);
    expect(out.filesChanged).toEqual(['src/a.js']);
    expect(out.patch).toContain('-const x = Array.isArray(v);');
    expect(out.patch).toContain('+const x = util.isArray(v);');
    expect(git(repo, 'rev-parse', 'HEAD').trim()).toBe(headBefore);
    expect(readFileSync(path.join(repo, 'src/a.js'), 'utf8')).toBe("const util = require('util');\nconst x = Array.isArray(v);\n");
  });

  it('--patch-out writes reverse patch outside the project and refuses inside-project paths', async () => {
    const repo = track(makeRepo({ 'src/a.js': "const util = require('util');\nconst x = util.isArray(v);\n" }));
    await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));

    const outDir = track(mkdtempSync(path.join(tmpdir(), 'nx-undo-out-')));
    const patchFile = path.join(outDir, 'reverse.patch');
    const okRes = await capture(() => main(['node', 'nexus', 'undo', repo, '--patch-out', patchFile]));
    expect(okRes.code).toBe(0);
    expect(existsSync(patchFile)).toBe(true);
    expect(readFileSync(patchFile, 'utf8')).toContain('+const x = util.isArray(v);');

    const badRes = await capture(() => main(['node', 'nexus', 'undo', repo, '--patch-out', path.join(repo, 'reverse.patch')]));
    expect(badRes.code).toBe(2);
  });

  it('--write reverts the last nexus commit even after later unrelated commits', async () => {
    const repo = track(makeRepo({
      'src/a.js': "const util = require('util');\nconst x = util.isArray(v);\n",
      'src/b.js': 'export const b = 1;\n',
    }));
    await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));
    const nexusSha = git(repo, 'rev-parse', 'HEAD').trim();

    writeFileSync(path.join(repo, 'src/b.js'), 'export const b = 2;\n');
    git(repo, 'add', 'src/b.js');
    git(repo, 'commit', '-q', '-m', 'unrelated change');

    const res = await capture(() => main(['node', 'nexus', 'undo', repo, '--write']));
    expect(res.code).toBe(0);
    const out = JSON.parse(res.out);
    expect(out.mode).toBe('write');
    expect(out.targetCommit).toBe(nexusSha);
    expect(out.revertedCommit).toBeTruthy();
    expect(readFileSync(path.join(repo, 'src/a.js'), 'utf8')).toBe("const util = require('util');\nconst x = util.isArray(v);\n");
    expect(readFileSync(path.join(repo, 'src/b.js'), 'utf8')).toBe('export const b = 2;\n');
    expect(git(repo, 'status', '--porcelain').trim()).toBe('');
  });

  it('exits 1 when reverse patch conflicts with a later commit and leaves tree clean', async () => {
    const repo = track(makeRepo({ 'src/a.js': "const util = require('util');\nconst x = util.isArray(v);\n" }));
    await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));

    writeFileSync(path.join(repo, 'src/a.js'), "const util = require('util');\nconst x = Array.isArray(v) ? 1 : 0;\n");
    git(repo, 'add', 'src/a.js');
    git(repo, 'commit', '-q', '-m', 'conflict on same line');
    const headBefore = git(repo, 'rev-parse', 'HEAD').trim();

    const dry = await capture(() => main(['node', 'nexus', 'undo', repo]));
    expect(dry.code).toBe(1);
    const dryOut = JSON.parse(dry.out);
    expect(dryOut.canApplyCleanly).toBe(false);

    const wr = await capture(() => main(['node', 'nexus', 'undo', repo, '--write']));
    expect(wr.code).toBe(1);
    expect(git(repo, 'rev-parse', 'HEAD').trim()).toBe(headBefore);
    expect(git(repo, 'status', '--porcelain').trim()).toBe('');
  });

  it('exits 2 on missing dir, non-git dir, no nexus commit, dirty tree, and missing git identity', async () => {
    const missing = await capture(() => main(['node', 'nexus', 'undo', '/nonexistent/nexus-undo-dir']));
    expect(missing.code).toBe(2);

    const nonGit = track(makeDir({ 'a.js': 'const x = 1;\n' }));
    const nonGitRes = await capture(() => main(['node', 'nexus', 'undo', nonGit]));
    expect(nonGitRes.code).toBe(2);

    const noNexus = track(makeRepo({ 'a.js': 'const x = 1;\n' }));
    const noNexusRes = await capture(() => main(['node', 'nexus', 'undo', noNexus]));
    expect(noNexusRes.code).toBe(2);

    const repo = track(makeRepo({ 'src/a.js': "const util = require('util');\nconst x = util.isArray(v);\n" }));
    await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));

    writeFileSync(path.join(repo, 'src/a.js'), 'dirty\n');
    const dirtyRes = await capture(() => main(['node', 'nexus', 'undo', repo, '--write']));
    expect(dirtyRes.code).toBe(2);
    git(repo, 'checkout', '--', 'src/a.js');

    const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
    const prevSystem = process.env.GIT_CONFIG_SYSTEM;
    const emptyCfg = path.join(track(mkdtempSync(path.join(tmpdir(), 'nx-empty-git-'))), 'empty.gitconfig');
    writeFileSync(emptyCfg, '');
    process.env.GIT_CONFIG_GLOBAL = emptyCfg;
    process.env.GIT_CONFIG_SYSTEM = emptyCfg;
    try {
      const noIdRes = await capture(() => main(['node', 'nexus', 'undo', repo, '--write']));
      expect(noIdRes.code).toBe(2);
    } finally {
      if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
      if (prevSystem === undefined) delete process.env.GIT_CONFIG_SYSTEM;
      else process.env.GIT_CONFIG_SYSTEM = prevSystem;
      ensureCommitIdentity();
    }
  });

  it('redacts secret-shaped tokens from exported reverse patch', async () => {
    const fakeToken = 'ghp_' + 'a'.repeat(36);
    const repo = track(makeRepo({ 'src/a.js': `const util = require('util');\nconst tok = "${fakeToken}";\nconst x = util.isArray(v);\n` }));
    await capture(() => main(['node', 'nexus', 'run', repo, '--recipe', 'nexus.util-is-array', '--write', '--commit']));

    const res = await capture(() => main(['node', 'nexus', 'undo', repo]));
    expect(res.code).toBe(0);
    expect(res.out).not.toContain(fakeToken);
    expect(res.out).toContain('[redacted]');
  });
});
