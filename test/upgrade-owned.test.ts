import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitConfigIsSet, isAncestor } from '../src/core/git.js';
import { isBatchFile, resolveSpawn } from '../src/core/spawn.js';
import { planFromMajor, planProject } from '../src/commands/project-plan.js';
import { validateProject, type StageEvent } from '../src/commands/validate.js';
import { cleanRepo, cleanup, git, snapshot, tmp, write } from './upgrade-fakes.js';

afterEach(cleanup);

describe('src/core/git.ts additions (T51)', () => {
  it('isAncestor: same commit, parent and child are true, a sibling is false', () => {
    const d = cleanRepo(22);
    const first = git(d, 'rev-parse', 'HEAD').trim();
    write(d, 'a.txt', '1'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'two');
    const second = git(d, 'rev-parse', 'HEAD').trim();
    git(d, 'checkout', '-q', '-b', 'side', first);
    write(d, 'b.txt', '1'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'side');
    const side = git(d, 'rev-parse', 'HEAD').trim();
    expect(isAncestor(d, first, second)).toBe(true);
    expect(isAncestor(d, first, first)).toBe(true);
    expect(isAncestor(d, second, first)).toBe(false);
    expect(isAncestor(d, second, side)).toBe(false);
  });
  it('isAncestor is false (never throws) for an unknown commit or a folder that is not a repository', () => {
    const d = cleanRepo(22);
    expect(isAncestor(d, 'f'.repeat(40), 'HEAD')).toBe(false);
    expect(isAncestor(tmp(), 'HEAD', 'HEAD')).toBe(false);
  });
  it('gitConfigIsSet: true when set to something, false when unset or empty', () => {
    const d = cleanRepo(22);
    expect(gitConfigIsSet(d, 'user.name')).toBe(true);
    expect(gitConfigIsSet(d, 'nexus.not-a-real-key')).toBe(false);
    git(d, 'config', 'nexus.empty-key', '');
    expect(gitConfigIsSet(d, 'nexus.empty-key')).toBe(false);
  });
});

describe('src/core/spawn.ts (the .cmd helper for Windows)', () => {
  it('other platforms and .exe files are started directly with an argument array', () => {
    expect(resolveSpawn('/usr/bin/npm', ['ci'], 'linux')).toEqual({ command: '/usr/bin/npm', args: ['ci'], windowsVerbatimArguments: false });
    expect(resolveSpawn('C:\\n\\node.exe', ['-v'], 'win32')).toEqual({ command: 'C:\\n\\node.exe', args: ['-v'], windowsVerbatimArguments: false });
    expect(resolveSpawn('C:\\n\\npm.cmd', ['ci'], 'linux').command).toBe('C:\\n\\npm.cmd');
  });
  it('npm.cmd on Windows goes through cmd.exe /d /s /c with the program path quoted', () => {
    const s = resolveSpawn('C:\\Program Files\\node\\npm.cmd', ['run', 'test'], 'win32');
    expect(s.command).toBe('cmd.exe');
    expect(s.args).toEqual(['/d', '/s', '/c', '"\"C:\\Program Files\\node\\npm.cmd\" run test"']);
    expect(s.windowsVerbatimArguments).toBe(true);
    expect(resolveSpawn('C:\\n\\npm.cmd', ['ci'], 'win32', 'C:\\Windows\\System32\\cmd.exe').command).toBe('C:\\Windows\\System32\\cmd.exe');
  });
  it('an argument with a shell metacharacter is refused, never passed to cmd.exe', () => {
    for (const bad of ['a&b', 'a|b', 'a>b', 'a"b', '%PATH%', 'a^b', 'a b', '$(x)', 'a;b', '']) expect(() => resolveSpawn('C:\\n\\npm.cmd', [bad], 'win32'), JSON.stringify(bad)).toThrow();
  });
  it('a batch file path with a metacharacter is refused', () => {
    for (const bad of ['C:\\a&b\\npm.cmd', 'C:\\a"b\\npm.cmd', 'C:\\%X%\\npm.cmd']) expect(() => resolveSpawn(bad, ['ci'], 'win32')).toThrow();
  });
  it('isBatchFile', () => {
    expect(isBatchFile('npm.CMD')).toBe(true);
    expect(isBatchFile('x.bat')).toBe(true);
    expect(isBatchFile('node.exe')).toBe(false);
  });
});

describe('src/commands/validate.ts additions (isolate, onStage, PATH for the path provider)', () => {
  const fake = (calls: Array<{ bin: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv }>) => (bin: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
    calls.push({ bin, args, cwd, ...(env ? { env } : {}) });
    return { status: 0, stdout: 'ok', stderr: '' };
  };

  it('isolate runs on a copy without .git and node_modules, and never writes the real folder', () => {
    const d = cleanRepo(22);
    write(d, 'node_modules/x/index.js', 'x');
    const before = snapshot(d);
    const calls: Array<{ bin: string; args: string[]; cwd: string }> = [];
    const copies: string[] = [];
    const exec = (bin: string, args: string[], cwd: string) => {
      calls.push({ bin, args, cwd });
      copies.push([existsSync(path.join(cwd, '.git')), existsSync(path.join(cwd, 'node_modules')), existsSync(path.join(cwd, 'package.json'))].join(','));
      writeFileSync(path.join(cwd, 'scratch.txt'), 'written in the copy');
      return { status: 0, stdout: '', stderr: '' };
    };
    const r = validateProject(d, { node: 22, provider: 'path', nodeBin: '/x/node', execute: true, out: tmp('nxu-ev-'), isolate: true, exec });
    expect(r.stages.find((s) => s.stage === 'test')?.status).toBe('passed');
    expect(calls.every((c) => c.cwd !== path.resolve(d))).toBe(true);
    expect(new Set(copies)).toEqual(new Set(['false,false,true']));
    expect(snapshot(d)).toEqual(before);
    expect(existsSync(calls[0]!.cwd)).toBe(false); // the copy is removed afterwards
  });

  it('isolate refuses a copy folder inside the project', () => {
    const d = cleanRepo(22);
    expect(() => validateProject(d, { node: 22, provider: 'path', nodeBin: '/x/node', execute: true, out: tmp('nxu-ev-'), isolate: true, tempRoot: path.join(d, 'tmp'), exec: fake([]) })).toThrow(/inside the project/);
  });

  it('without isolate the path provider still runs in the project folder (unchanged behaviour)', () => {
    const d = cleanRepo(22);
    const calls: Array<{ cwd: string }> = [];
    validateProject(d, { node: 22, provider: 'path', nodeBin: '/x/node', execute: true, out: tmp('nxu-ev-'), exec: fake(calls as never) });
    expect(calls[0]!.cwd).toBe(path.resolve(d));
  });

  it('onStage reports start and end for each stage that runs, with names and results only', () => {
    const d = cleanRepo(22);
    const events: StageEvent[] = [];
    validateProject(d, { node: 22, provider: 'path', nodeBin: '/x/node', execute: true, out: tmp('nxu-ev-'), onStage: (e) => events.push(e), exec: fake([]) });
    const summary = events.map((e) => `${e.stage}:${e.phase}`);
    expect(summary).toContain('install:start');
    expect(summary.indexOf('install:start')).toBeLessThan(summary.indexOf('install:end'));
    expect(summary).toContain('test:end');
    expect(summary).toContain('lint:end'); // a stage that is not run still ends (no script)
    expect(events.find((e) => e.stage === 'lint' && e.phase === 'end')?.result?.status).toBe('not-run');
    expect(JSON.stringify(events)).not.toContain('"ok"'); // no output text is carried
  });

  it('the path provider puts the Node under test first on PATH', () => {
    const d = cleanRepo(22);
    const calls: Array<{ env?: NodeJS.ProcessEnv }> = [];
    validateProject(d, { node: 22, provider: 'path', nodeBin: path.join(path.sep, 'x', 'node22', 'bin', 'node'), execute: true, out: tmp('nxu-ev-'), exec: fake(calls as never) });
    expect((calls[0]!.env!.PATH ?? '').startsWith(path.join(path.sep, 'x', 'node22', 'bin') + path.delimiter)).toBe(true);
  });

  it('the log of a stage is written in the evidence folder', () => {
    const d = cleanRepo(22);
    const out = tmp('nxu-ev-');
    validateProject(d, { node: 22, provider: 'path', nodeBin: '/x/node', execute: true, out, exec: fake([]) });
    expect(readFileSync(path.join(out, 'install.log'), 'utf8')).toContain('ok');
  });
});

describe('planFromMajor (extracted from planProject, T51)', () => {
  it('gives the rungs, knowledge-base entries and detect rules for a major without touching a file', () => {
    const p = planFromMajor(18);
    expect(p.rungs.map((r) => r.major)).toEqual([19, 20, 21, 22, 23, 24]);
    expect(p.detectRules.every((r) => r.sinceMajor > 18 && r.sinceMajor <= 24)).toBe(true);
    expect(p.detectRulesAlreadyActive.every((r) => r.sinceMajor <= 18)).toBe(true);
  });
  it('planProject returns the same fields as planFromMajor for the declared major', async () => {
    const d = cleanRepo(18);
    const plan = await planProject(d);
    expect(plan.status).toBe('ok');
    const from = planFromMajor(18);
    expect(plan.rungs).toEqual(from.rungs);
    expect(plan.detectRules.map((r) => r.id)).toEqual(from.detectRules.map((r) => r.id));
    expect(plan.continuous).toEqual(from.continuous);
  });
});
