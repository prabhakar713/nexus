import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync as realSpawnSync } from 'node:child_process';
import path from 'node:path';
import type { SelftestDocument } from '../src/selftest/types.js';
import { tempDir } from './phase3-helpers.js';

/**
 * T46 F6-A06 (real git, PATH emptied), A07 (real git, identity unset), A08 (no npm), A09 (network modules stubbed to throw) and A13 (no setting changed:
 * every program the selftest starts is recorded). The recorded calls are the proof that git is the only program and that it runs with shell false.
 */
const started = vi.hoisted(() => [] as Array<{ fn: string; command: string; args: string[]; shell: unknown }>);
const netCalls = vi.hoisted(() => [] as string[]);

vi.mock('node:child_process', async (orig) => {
  const m = await orig<typeof import('node:child_process')>();
  const rec = (fn: string) => (command: string, a?: unknown, b?: unknown): void => {
    const args = Array.isArray(a) ? (a as string[]) : [];
    const opts = (Array.isArray(a) ? b : a) as { shell?: unknown } | undefined;
    started.push({ fn, command, args, shell: opts?.shell });
  };
  const wrap = <F extends (...a: never[]) => unknown>(name: string, f: F): F => ((...a: never[]) => { rec(name)(...(a as unknown as [string, unknown, unknown])); return f(...a); }) as F;
  return {
    ...m,
    spawn: wrap('spawn', m.spawn), spawnSync: wrap('spawnSync', m.spawnSync), exec: wrap('exec', m.exec), execSync: wrap('execSync', m.execSync),
    execFile: wrap('execFile', m.execFile), execFileSync: wrap('execFileSync', m.execFileSync), fork: wrap('fork', m.fork),
  };
});

const makeStub = vi.hoisted(() => () => {
  const stub: Record<string, unknown> = new Proxy({}, {
    get: (_t, key) => {
      if (key === 'default') return stub;
      if (key === '__esModule') return true;
      return (..._args: unknown[]) => { netCalls.push(String(key)); throw new Error('network is stubbed'); };
    },
    has: () => true,
  });
  return stub;
});
vi.mock('node:net', () => makeStub());
vi.mock('node:http', () => makeStub());
vi.mock('node:https', () => makeStub());
vi.mock('node:http2', () => makeStub());
vi.mock('node:dns', () => makeStub());
vi.mock('node:tls', () => makeStub());
vi.mock('node:dgram', () => makeStub());

import { runSelftestCommand, spawnGit } from '../src/commands/selftest.js';

const hasGit = realSpawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const find = (doc: SelftestDocument, id: string) => doc.checks.find((c) => c.id === id)!;
const NOW = '2026-11-28T09:15:00Z';

const onNode24Plus = Number(process.versions.node.split('.')[0]) >= 24;

function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) saved[k] = process.env[k];
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return fn().finally(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

afterEach(() => { started.length = 0; netCalls.length = 0; });

describe('F6-A06 NEGATIVE: git missing, with the real spawn (T46)', () => {
  it('PATH pointing at an empty folder: spawnGit reports "not started" and the selftest gives ST-14 and ST-15 warn GIT_MISSING, PASS_WITH_WARNINGS', async () => {
    const empty = tempDir('nx-st-emptypath-');
    await withEnv(process.platform === 'win32' ? { Path: empty } : { PATH: empty }, async () => {
      expect(await spawnGit(['--version'])).toEqual({ started: false, status: null });
      const r = await runSelftestCommand({ now: NOW });
      const doc = r.stdout as SelftestDocument;
      expect(find(doc, 'ST-14')).toMatchObject({ status: 'warn', code: 'GIT_MISSING' });
      expect(find(doc, 'ST-15')).toMatchObject({ status: 'warn', code: 'GIT_MISSING' });
      expect(doc.verdict).toBe(onNode24Plus ? 'PASS_WITH_WARNINGS' : 'FAIL');
      expect(r.exitCode).toBe(onNode24Plus ? 0 : 1);
    });
  });
});

describe.skipIf(!hasGit)('F6-A07 NEGATIVE: git identity unset, with the real git (T46)', () => {
  function isolatedGit(configText: string | null): Record<string, string | undefined> {
    const home = tempDir('nx-st-home-');
    const cfg = path.join(home, 'gitconfig');
    writeFileSync(cfg, configText ?? '');
    return { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'xdg'), GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: undefined };
  }

  it('GIT_CONFIG_GLOBAL pointing at an empty file -> ST-15 warn NOT_CONFIGURED while ST-14 is ok', async () => {
    await withEnv(isolatedGit(null), async () => {
      const doc = (await runSelftestCommand({ now: NOW })).stdout as SelftestDocument;
      expect(find(doc, 'ST-14')).toMatchObject({ status: 'ok' });
      expect(find(doc, 'ST-15')).toMatchObject({ status: 'warn', yes: false, code: 'NOT_CONFIGURED' });
    });
  });

  it('with both values set -> ST-15 ok, and the values appear nowhere in the result', async () => {
    await withEnv(isolatedGit('[user]\n\tname = SYN_GIT_NAME_MARKER\n\temail = syn.marker@example.invalid\n'), async () => {
      const r = await runSelftestCommand({ now: NOW });
      expect(find(r.stdout as SelftestDocument, 'ST-15')).toMatchObject({ status: 'ok', code: null });
      expect(JSON.stringify(r)).not.toMatch(/SYN_GIT_NAME_MARKER|syn\.marker/);
    });
  });

  it('only one of the two values set -> NOT_CONFIGURED', async () => {
    await withEnv(isolatedGit('[user]\n\tname = SYN_GIT_NAME_MARKER\n'), async () => {
      expect(find((await runSelftestCommand({ now: NOW })).stdout as SelftestDocument, 'ST-15')).toMatchObject({ status: 'warn', code: 'NOT_CONFIGURED' });
    });
  });
});

describe.skipIf(!hasGit)('F6-A13 and A08: every program the selftest starts is recorded (T46)', () => {
  const ALLOWED = [['--version'], ['config', '--get', 'user.name'], ['config', '--get', 'user.email'], ['rev-parse', '--git-dir']].map((a) => a.join(' '));

  it('only git, only version, identity and git-dir reads, always with shell false; no registry tool, no npm, no write to the git configuration', async () => {
    const r = await runSelftestCommand({ now: NOW });
    expect(onNode24Plus ? ['PASS', 'PASS_WITH_WARNINGS'] : ['FAIL']).toContain((r.stdout as SelftestDocument).verdict);
    expect(started.length).toBeGreaterThan(0);
    const tail = (args: string[]): string => {
      const a = [...args];
      while (a[0] === '-c' || a[0] === '-C') a.splice(0, 2);
      return a.join(' ');
    };
    for (const s of started) {
      expect(s.command, JSON.stringify(s)).toBe('git');
      expect(s.shell, JSON.stringify(s)).toBe(false);
      expect(s.args.join(' '), JSON.stringify(s)).toContain('core.fsmonitor=');
      expect(ALLOWED, JSON.stringify(s)).toContain(tail(s.args));
    }
    expect(started.map((s) => tail(s.args))).toContain('--version');
    expect(started.map((s) => tail(s.args)).filter((a) => a === '--version')).toHaveLength(1); // ST-15 stops at the first unset key, so one or two `config --get` follow
    expect(started.some((s) => /^(reg|reg\.exe|powershell|pwsh|cmd|sh|bash|npm|node|fsutil|setx)$/i.test(s.command))).toBe(false);
  });

  it('A08: with a PATH that has no npm the verdict is still PASS-class', async () => {
    const dirs = (process.env.PATH ?? '').split(path.delimiter);
    const gitDir = dirs.find((d) => d && existsSync(path.join(d, process.platform === 'win32' ? 'git.exe' : 'git')));
    if (!gitDir || existsSync(path.join(gitDir, process.platform === 'win32' ? 'npm.cmd' : 'npm'))) return; // cannot build a PATH with git and without npm here
    await withEnv({ PATH: gitDir }, async () => {
      expect(realSpawnSync('npm', ['--version'], { stdio: 'ignore' }).error).toBeTruthy(); // npm really is not reachable
      const r = await runSelftestCommand({ now: NOW });
      expect(onNode24Plus ? ['PASS', 'PASS_WITH_WARNINGS'] : ['FAIL']).toContain((r.stdout as SelftestDocument).verdict);
      expect(r.exitCode).toBe(onNode24Plus ? 0 : 1);
    });
  });
});

describe('F6-A09 no network: network modules stubbed to throw (T46)', () => {
  it('gives the same result as without the stubs and no stubbed function is ever called', async () => {
    const r = await runSelftestCommand({ now: NOW });
    const doc = r.stdout as SelftestDocument;
    expect(doc.checks).toHaveLength(24);
    expect(doc.checks.filter((c) => c.status === 'fail').map((c) => c.id)).toEqual(onNode24Plus ? [] : ['ST-01']);
    expect(r.exitCode).toBe(onNode24Plus ? 0 : 1);
    expect(netCalls).toEqual([]);
  });

  it('the source of the feature imports none of the network modules and only the allow-listed file imports child_process', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const files = ['src/commands/selftest.ts', 'src/cli/register-selftest.ts', 'src/selftest/types.ts', 'src/selftest/checks.ts', 'src/selftest/run.ts', 'src/selftest/facts.ts', 'src/selftest/manifest.ts', 'src/selftest/render.ts', 'src/selftest/outpath.ts', 'src/selftest/errors.ts', 'src/selftest/verdict.ts'];
    for (const f of files) {
      const text = readFileSync(path.join(root, f), 'utf8');
      expect(text, f).not.toMatch(/from\s+['"](?:node:)?(?:http|https|http2|net|dns|tls|dgram)['"]/);
      if (f !== 'src/commands/selftest.ts') expect(text, f).not.toMatch(/child_process/);
    }
    expect(readFileSync(path.join(root, 'src/commands/selftest.ts'), 'utf8')).toMatch(/shell: false/);
  });
});
