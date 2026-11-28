import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { main } from '../src/cli/index.js';
import { capture, makeRepo } from './helpers.js';

const SRC = "import util from 'util';\nexport const f = (v) => util.isArray(v);\n";
const FIXED = "import util from 'util';\nexport const f = (v) => Array.isArray(v);\n";
const R = ['nexus.util-is-array'];

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
}

function identify(dir: string): void {
  git(dir, 'config', 'user.name', 'Nexus Test');
  git(dir, 'config', 'user.email', 'nexus@example.test');
}

describe('git workflow', () => {
  it('creates a branch, commits only the changed files, and leaves the original branch', async () => {
    const d = makeRepo({ 'src/a.js': SRC, 'src/b.js': 'const n = 1;\n' });
    identify(d);
    const original = git(d, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    const base = git(d, 'rev-parse', 'HEAD').trim();
    await runRecipes(d, R, { write: true, branch: 'nexus/migrate-node-24', commit: true });
    expect(git(d, 'rev-parse', original).trim()).toBe(base);
    expect(git(d, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('nexus/migrate-node-24');
    expect(git(d, 'log', '-1', '--format=%s').trim()).toBe('nexus: nexus.util-is-array');
    expect(git(d, 'show', '--name-only', '--pretty=format:', 'HEAD').trim()).toBe('src/a.js');
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(FIXED);
    expect(readFileSync(path.join(d, 'src/b.js'), 'utf8')).toBe('const n = 1;\n');
  });

  it('NEGATIVE: refuses an existing branch', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    identify(d);
    const original = git(d, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    git(d, 'checkout', '-q', '-b', 'nexus/migrate-node-24');
    git(d, 'checkout', '-q', original);
    await expect(runRecipes(d, R, { write: true, branch: 'nexus/migrate-node-24', commit: true })).rejects.toThrow(/already exists/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });

  it('NEGATIVE: refuses a dirty tree', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    identify(d);
    writeFileSync(path.join(d, 'wip.txt'), 'work in progress');
    await expect(runRecipes(d, R, { write: true, branch: 'nexus/migrate-node-24', commit: true })).rejects.toThrow(/uncommitted/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });

  it('NEGATIVE: refuses --branch or --commit without --write', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    await expect(runRecipes(d, R, { write: false, branch: 'nexus/x' })).rejects.toThrow(/require --write/);
    await expect(runRecipes(d, R, { write: false, commit: true })).rejects.toThrow(/require --write/);
    const cap = await capture(() => main(['node', 'nexus', 'run', d, '--recipe', 'nexus.util-is-array', '--commit']));
    expect(cap.code).toBe(2);
    expect(cap.err).toMatch(/^nexus: /);
  });

  it('does not commit when nothing changed', async () => {
    const d = makeRepo({ 'a.js': 'const n = 1;\n' });
    identify(d);
    const head = git(d, 'rev-parse', 'HEAD').trim();
    await runRecipes(d, R, { write: true, branch: 'nexus/noop', commit: true });
    expect(git(d, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(git(d, 'rev-list', '--count', 'HEAD').trim()).toBe('1');
  });

  it('NEGATIVE: fails clearly when git identity is missing', async () => {
    const d = makeRepo({ 'src/a.js': SRC });
    const empty = path.join(tmpdir(), `empty-gitconfig-${process.pid}`);
    writeFileSync(empty, '');
    const prev = {
      global: process.env.GIT_CONFIG_GLOBAL,
      system: process.env.GIT_CONFIG_SYSTEM,
      nosystem: process.env.GIT_CONFIG_NOSYSTEM,
    };
    process.env.GIT_CONFIG_GLOBAL = empty;
    process.env.GIT_CONFIG_SYSTEM = empty;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    try {
      await expect(runRecipes(d, R, { write: true, commit: true })).rejects.toThrow(/user\.name/);
      expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
    } finally {
      if (prev.global === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = prev.global;
      if (prev.system === undefined) delete process.env.GIT_CONFIG_SYSTEM; else process.env.GIT_CONFIG_SYSTEM = prev.system;
      if (prev.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM; else process.env.GIT_CONFIG_NOSYSTEM = prev.nosystem;
    }
  });
});
