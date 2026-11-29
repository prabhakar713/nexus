/** T50: doctor v2 (UX design 02-doctor.md, 08 section 9). A fake Probe lets Windows behaviour be tested on any OS. */
import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runDoctor, type DoctorReport } from '../src/commands/doctor.js';
import { parseNpmrc, runDoctorCommand, runDoctorV2, type DoctorCommandArgs, type DoctorReportV2 } from '../src/commands/doctor-v2.js';
import { headline, renderDoctorJson, renderDoctorText } from '../src/commands/doctor-render.js';
import { ENV_PATH_NAMES, realProbe, type Probe, type RunResult } from '../src/core/probe.js';
import { CATALOGUE } from '../src/core/error-catalogue.js';
import { registerDoctorV2 } from '../src/cli/register-doctor-v2.js';
import type { CliContext, CommandResult } from '../src/core/cmd.js';
import type { ProjectPlan } from '../src/commands/project-plan.js';
import { makeRepo } from './helpers.js';

const NINE = ['node-version', 'platform', 'git', 'npm', 'temp-writable', 'cwd-writable', 'proxy-env', 'knowledge-base', 'parser'];

const BASE: DoctorReport = {
  ok: true,
  checks: NINE.map((name) => ({ name, status: 'ok' as const, detail: `${name} detail` })),
};
const base = (): DoctorReport => BASE;

interface FakeSpec {
  platform?: string;
  files?: Record<string, string>;
  dirs?: string[];
  env?: Record<string, string>;
  tty?: boolean;
  tmp?: string;
  home?: string;
  nexusRoot?: string;
  nodeMajor?: number;
  free?: number | null;
  rename?: { attempts: number; failures: number; codes: string[] } | null;
  run?: (cmd: string, args: string[]) => RunResult | null | undefined;
}
type Fake = Probe & { calls: string[] };

const ok = (stdout = ''): RunResult => ({ status: 0, stdout, stderr: '' });
const bad = (stderr = ''): RunResult => ({ status: 1, stdout: '', stderr });

function fake(spec: FakeSpec = {}): Fake {
  const norm = (s: string) => s.replace(/\\/g, '/');
  const files = Object.fromEntries(Object.entries(spec.files ?? {}).map(([k, v]) => [norm(k), v]));
  const dirs = new Set((spec.dirs ?? []).map(norm));
  const env = spec.env ?? {};
  const calls: string[] = [];
  return {
    calls,
    platform: () => spec.platform ?? 'linux',
    nodeMajor: () => spec.nodeMajor ?? 24,
    isTTY: () => spec.tty === true,
    env: (n) => env[n] !== undefined,
    envIs: (n, v) => env[n] === v,
    envNames: (pre) => Object.keys(env).filter((k) => k.toLowerCase().startsWith(pre.toLowerCase())),
    envPath: (n) => (ENV_PATH_NAMES as readonly string[]).includes(n) ? (env[n] ?? null) : (() => { throw new Error('refused ' + n); })(),
    run: (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      const r = spec.run?.(cmd, args);
      return r === undefined ? bad() : r;
    },
    exists: (p) => { const k = p.replace(/\\/g, '/'); return k in files || dirs.has(k); },
    isDir: (p) => dirs.has(p.replace(/\\/g, '/')),
    listDir: (p) => { const k = p.replace(/\\/g, '/'); return dirs.has(k) ? Object.keys(files).filter((f) => f.startsWith(k + '/')).map((f) => f.slice(k.length + 1)) : null; },
    readText: (p) => files[p.replace(/\\/g, '/')] ?? null,
    fsFree: () => (spec.free === undefined ? 50 * 2 ** 30 : spec.free),
    renameProbe: () => (spec.rename === undefined ? { attempts: 40, failures: 0, codes: [] } : spec.rename),
    tmpdir: () => spec.tmp ?? '/tmp',
    homedir: () => spec.home ?? '/home/someone',
    nexusRoot: () => spec.nexusRoot ?? '/opt/nexus',
  };
}

const PROJ = '/w/projects/payments-api';
const goodFiles = (extra: Record<string, string> = {}): Record<string, string> => ({
  [`${PROJ}/package.json`]: JSON.stringify({ name: 'payments-api', scripts: { test: 'vitest', build: 'tsc' }, engines: { node: '18' } }),
  [`${PROJ}/package-lock.json`]: JSON.stringify({ lockfileVersion: 3 }),
  ...extra,
});
const planOf = (over: Partial<ProjectPlan> = {}): (() => Promise<ProjectPlan>) => async () => ({
  project: PROJ, status: 'ok', reason: '', target: 24, current: 18, sources: [{ file: 'package.json', kind: 'engines', declared: '18', class: 'plain-major', major: 18 }],
  warnings: [], rungs: [], kbEntries: [], continuous: [], detectRules: [], detectRulesAlreadyActive: [], checkedOn: '2026-01-01', ...over,
});
const gitOk = (cmd: string, args: string[]): RunResult | null | undefined => {
  if (cmd !== 'git') return undefined;
  if (args.includes('--is-inside-work-tree')) return ok('true\n');
  if (args.includes('--verify')) return ok('abc\n');
  if (args.includes('status')) return ok('');
  return undefined;
};
const projectProbe = (extra: FakeSpec = {}): Fake => fake({ files: goodFiles(), dirs: [PROJ], run: gitOk, ...extra });
const by = (r: DoctorReportV2, name: string) => r.checks.filter((c) => c.name === name);
const one = (r: DoctorReportV2, name: string) => { const c = by(r, name); expect(c, name).toHaveLength(1); return c[0]; };

describe('runDoctorV2 wraps runDoctor', () => {
  it('returns exactly the nine existing checks first, with the same status and detail, and runDoctor itself is unchanged', async () => {
    const direct = runDoctor();
    expect(direct.checks.map((c) => c.name)).toEqual(NINE);
    const r = await runDoctorV2({ noProbes: true }, fake());
    expect(r.checks.slice(0, 9).map((c) => c.name)).toEqual(NINE);
    for (const [i, c] of direct.checks.entries()) {
      expect(r.checks[i].status).toBe(c.status);
      expect(r.checks[i].detail).toBe(c.detail);
      expect(r.checks[i].scope).toBe('system');
    }
    expect(r.schema).toBe('nexus.doctor/1');
    expect(r.project).toBeNull();
  });

  it('every check has name, scope, status, code, detail, fix; ok has null code and fix, others have a fix', async () => {
    const r = await runDoctorV2({ project: PROJ, base, planner: planOf() }, projectProbe({ platform: 'win32', run: (c, a) => gitOk(c, a) ?? (c === 'powershell.exe' ? ok('Restricted\n') : undefined) }));
    expect(r.checks.length).toBeGreaterThan(20);
    for (const c of r.checks) {
      expect(Object.keys(c).sort()).toEqual(['code', 'detail', 'fix', 'name', 'scope', 'status']);
      expect(c.detail.length).toBeGreaterThan(0);
      if (c.status === 'ok') { expect(c.code).toBeNull(); expect(c.fix).toBeNull(); }
      else expect(typeof c.fix).toBe('string');
      if (c.code !== null) expect(CATALOGUE.some((e) => e.code === c.code), c.code).toBe(true);
    }
    expect(r.counts.ok + r.counts.warn + r.counts.fail).toBe(r.checks.length);
    expect(r.ok).toBe(r.counts.fail === 0);
    expect(r.project).toBe('payments-api');
  });

  it('adds fix and a code to a failing existing check without touching its detail', async () => {
    const bad9: DoctorReport = { ok: false, checks: [...BASE.checks.slice(0, 7), { name: 'knowledge-base', status: 'fail', detail: 'kb broken' }, { name: 'parser', status: 'ok', detail: 'ok' }] };
    bad9.checks[0] = { name: 'node-version', status: 'fail', detail: 'too old' };
    bad9.checks[2] = { name: 'git', status: 'warn', detail: 'git not found' };
    const r = await runDoctorV2({ noProbes: true, base: () => bad9 }, fake());
    expect(one(r, 'node-version')).toMatchObject({ code: 'NX-E103', detail: 'too old', status: 'fail' });
    expect(one(r, 'knowledge-base')).toMatchObject({ code: 'NX-E105', detail: 'kb broken' });
    expect(one(r, 'git').fix).toMatch(/Git for Windows/);
    expect(r.ok).toBe(false);
  });
});

describe('system checks with a fake probe', () => {
  const winRun = (reg: string, policy: string) => (cmd: string, args: string[]): RunResult | null | undefined => {
    if (cmd === 'reg') return ok(`\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\FileSystem\r\n    LongPathsEnabled    REG_DWORD    ${reg}\r\n`);
    if (cmd === 'powershell.exe') return ok(policy + '\r\n');
    if (cmd === 'git' && args.join(' ') === 'config --get core.longpaths') return ok('true\n');
    if (cmd === 'git' && args.join(' ') === 'config --get core.autocrlf') return ok('true\n');
    if (cmd === 'git' && args[0] === 'config') return ok('set\n');
    if (cmd === 'cmd.exe') return ok('Active code page: 65001\r\n');
    if (cmd === 'docker') return ok('27.0.3\n');
    return undefined;
  };

  it('windows long paths off (NX-W101) and a Restricted execution policy (NX-W106) warn, with fixes', async () => {
    const r = await runDoctorV2({ base }, fake({ platform: 'win32', run: winRun('0x0', 'Restricted') }));
    expect(one(r, 'windows-long-paths')).toMatchObject({ status: 'warn', code: 'NX-W101' });
    expect(one(r, 'windows-long-paths').fix).toMatch(/long paths/);
    expect(one(r, 'execution-policy')).toMatchObject({ status: 'warn', code: 'NX-W106' });
    expect(one(r, 'execution-policy').detail).toContain('Restricted');
  });
  it('long paths on and RemoteSigned are ok', async () => {
    const r = await runDoctorV2({ base }, fake({ platform: 'win32', run: winRun('0x1', 'RemoteSigned') }));
    expect(one(r, 'windows-long-paths').status).toBe('ok');
    expect(one(r, 'execution-policy').status).toBe('ok');
    expect(one(r, 'git-longpaths').status).toBe('ok');
    expect(one(r, 'console').detail).toContain('code page 65001');
  });
  it('the win32-only checks do not exist on other systems', async () => {
    const r = await runDoctorV2({ base }, fake({ platform: 'linux' }));
    expect(by(r, 'windows-long-paths')).toHaveLength(0);
    expect(by(r, 'execution-policy')).toHaveLength(0);
  });
  it('git settings: identity set or not set only, long paths and autocrlf warn on win32 only', async () => {
    const run = (cmd: string, args: string[]): RunResult | null | undefined => (cmd === 'git' && args[0] === 'config' ? (args[2] === 'user.email' ? ok('secret@corp.example\n') : undefined) : undefined);
    const w = await runDoctorV2({ base }, fake({ platform: 'win32', run }));
    expect(one(w, 'git-longpaths')).toMatchObject({ status: 'warn', code: 'NX-W103' });
    expect(one(w, 'git-autocrlf')).toMatchObject({ status: 'warn', code: 'NX-W105' });
    expect(one(w, 'git-identity')).toMatchObject({ status: 'warn', code: 'NX-W104' });
    expect(one(w, 'git-identity').detail).toContain('user.name');
    expect(JSON.stringify(w)).not.toContain('secret@corp');
    const l = await runDoctorV2({ base }, fake({ platform: 'linux', run }));
    expect(one(l, 'git-longpaths').status).toBe('ok');
    expect(one(l, 'git-autocrlf').status).toBe('ok');
  });
  it('path lengths: temp over 50 (NX-W114) and NEXUS over 90 (NX-W102)', async () => {
    const r = await runDoctorV2({ base }, fake({ tmp: '/t'.repeat(30), nexusRoot: '/n'.repeat(60) }));
    expect(one(r, 'temp-path-length').code).toBe('NX-W114');
    expect(one(r, 'nexus-path').code).toBe('NX-W102');
    const s = await runDoctorV2({ base, workspace: { schema: 'nexus.workspace/1', tempRoot: 'C:/w/tmp' } }, fake({ tmp: '/t'.repeat(30) }));
    expect(one(s, 'temp-path-length').status).toBe('ok');
  });
  it('disk space: 2 GiB ok, 1 GiB warn NX-W109, 0.2 GiB fail NX-E104, unknown ok', async () => {
    const at = async (free: number | null) => one(await runDoctorV2({ base }, fake({ free })), 'disk-space');
    expect((await at(3 * 2 ** 30)).status).toBe('ok');
    expect(await at(2 ** 30)).toMatchObject({ status: 'warn', code: 'NX-W109' });
    expect(await at(0.2 * 2 ** 30)).toMatchObject({ status: 'fail', code: 'NX-E104' });
    expect((await at(null)).status).toBe('ok');
  });
  it('rename probe failures warn NX-W110 and name only the error codes', async () => {
    const r = await runDoctorV2({ base }, fake({ rename: { attempts: 40, failures: 3, codes: ['EPERM'] } }));
    expect(one(r, 'rename-probe')).toMatchObject({ status: 'warn', code: 'NX-W110' });
    expect(one(r, 'rename-probe').detail).toContain('3 of 40');
    expect(one(await runDoctorV2({ base }, fake({ rename: null })), 'rename-probe').status).toBe('ok');
  });
  it('docker answering or not (NX-W108); node providers list majors and warn NX-W107 when only this Node exists', async () => {
    const none = await runDoctorV2({ base }, fake());
    expect(one(none, 'docker')).toMatchObject({ status: 'warn', code: 'NX-W108' });
    expect(one(none, 'node-providers')).toMatchObject({ status: 'warn', code: 'NX-W107' });
    const nvm = 'C:\\nvm';
    const rich = await runDoctorV2({ base, workspace: { schema: 'nexus.workspace/1', nodeBins: { '18': 'C:\\w\\node\\v18\\node.exe', '16': 'C:\\gone\\node.exe' } } }, fake({
      platform: 'win32', env: { NVM_HOME: nvm }, dirs: [nvm], files: { [`${nvm}\\v20.11.0`]: '', [`${nvm}\\v22.1.0`]: '', 'C:\\w\\node\\v18\\node.exe': '' },
      run: (cmd) => (cmd === 'docker' ? ok('27.0.3\n') : undefined),
    }));
    expect(one(rich, 'docker').status).toBe('ok');
    const d = one(rich, 'node-providers');
    expect(d.status).toBe('ok');
    expect(d.detail).toContain('18 (portable)');
    expect(d.detail).toContain('20 (nvm-windows)');
    expect(d.detail).toContain('24 (this Node)');
    expect(d.detail).not.toContain('16');
    expect(d.detail).toContain('docker');
  });
  it('console reports colour state and never the TERM value other than dumb', async () => {
    expect(one(await runDoctorV2({ base }, fake({ tty: true })), 'console').detail).toContain('colour on');
    expect(one(await runDoctorV2({ base }, fake({ tty: true, env: { NO_COLOR: '1' } })), 'console').detail).toContain('NO_COLOR is set');
    expect(one(await runDoctorV2({ base }, fake({ tty: true, env: { TERM: 'dumb' } })), 'console').detail).toContain('TERM is dumb');
    expect(one(await runDoctorV2({ base }, fake({ tty: false })), 'console').detail).toContain('not a terminal');
  });
});

describe('--no-probes', () => {
  it('makes no probe run call, system or project, and says so', async () => {
    const p = projectProbe({ platform: 'win32' });
    const r = await runDoctorV2({ project: PROJ, noProbes: true, base, planner: planOf() }, p);
    expect(p.calls).toEqual([]);
    for (const n of ['windows-long-paths', 'git-longpaths', 'git-identity', 'git-autocrlf', 'execution-policy', 'docker', 'git-repo']) {
      expect(one(r, n)).toMatchObject({ status: 'ok', detail: 'not checked (--no-probes)' });
    }
    expect(by(r, 'git-clean')).toHaveLength(0);
  });
  it('NEXUS_NO_PROBES=1 does the same as the flag', async () => {
    const p = projectProbe({ platform: 'win32' });
    const r = await runDoctorCommand({ project: PROJ, probe: p, base, planner: planOf(), workspace: null, env: { NEXUS_NO_PROBES: '1' } });
    expect(p.calls).toEqual([]);
    expect((r.stdout as DoctorReportV2).checks.some((c) => c.detail === 'not checked (--no-probes)')).toBe(true);
  });
  it('the file-based checks still run', async () => {
    const r = await runDoctorV2({ project: PROJ, noProbes: true, base, planner: planOf() }, projectProbe());
    expect(one(r, 'lockfile').detail).toContain('version 3');
    expect(one(r, 'scripts').status).toBe('ok');
  });
});

describe('secrets never appear (02 section 1)', () => {
  const SECRET = 'npm_SEEDEDTOKEN0123456789';
  const userRc = ['registry=https://corp:hunter2@registry.leap-seeded.invalid/npm/', `//registry.leap-seeded.invalid/npm/:_authToken=${SECRET}`, '_auth=QUJDREVGRw==', ''].join('\n');
  const projRc = ['# project', 'strict-ssl=true', `//registry.leap-seeded.invalid/npm/:_authToken=${SECRET}`, ''].join('\n');
  const spec = (): Fake => projectProbe({
    home: '/home/seeded-user',
    files: goodFiles({ '/home/seeded-user/.npmrc': userRc, [`${PROJ}/.npmrc`]: projRc, [`${PROJ}/.env`]: 'DB_PASSWORD=envsecret\n' }),
    env: { NPM_CONFIG_REGISTRY: 'https://env:envsecret@registry.leap-seeded.invalid/', HTTPS_PROXY: 'http://u:proxysecret@proxy.leap-seeded.invalid:8080' },
  });
  const forbidden = [SECRET, 'hunter2', 'QUJDREVGRw', 'envsecret', 'proxysecret', 'registry.leap-seeded', 'proxy.leap-seeded', 'seeded-user', '://', '_authToken='];

  it('json, text and accessible output hold no token, URL, host, user name or .env value; the project .npmrc auth line is reported by line number', async () => {
    const args: DoctorCommandArgs = { project: PROJ, probe: spec(), base, planner: planOf(), workspace: null, env: {}, isTTY: false };
    const json = await runDoctorCommand(args);
    const text = await runDoctorCommand({ ...args, probe: spec(), format: 'text' });
    const acc = await runDoctorCommand({ ...args, probe: spec(), accessible: true });
    const all = [renderDoctorJson(json.stdout as DoctorReportV2), text.stdoutText!, acc.stdoutText!];
    for (const out of all) for (const f of forbidden) expect(out, f).not.toContain(f);
    const rep = json.stdout as DoctorReportV2;
    expect(one(rep, 'project-npmrc')).toMatchObject({ status: 'warn', code: 'NX-W112' });
    expect(one(rep, 'project-npmrc').detail).toContain('line 3');
    expect(one(rep, 'leap-npmrc').status).toBe('ok');
  });
  it('--show-host prints the host name from the registry line and still nothing else', async () => {
    const r = await runDoctorV2({ project: PROJ, showHost: true, base, planner: planOf() }, spec());
    const text = JSON.stringify(r);
    expect(text).toContain('registry.leap-seeded.invalid');
    for (const f of [SECRET, 'hunter2', 'QUJDREVGRw', 'envsecret', 'proxysecret', 'proxy.leap-seeded', 'seeded-user', '://', '_authToken=']) expect(text, f).not.toContain(f);
  });
  it('a credential inside a registry URL counts as an auth line; the .env file is never read', async () => {
    expect(parseNpmrc('registry=https://corp:pw@host.invalid/\n').authLines).toEqual([1]);
    expect(parseNpmrc('registry=https://host.invalid/\n#_authToken=x\n').authLines).toEqual([]);
    expect(parseNpmrc('@s:registry=https://host.invalid/x\n').hosts).toEqual(['host.invalid']);
    // the fake would return the .env text if asked; it must never be asked
    const asked: string[] = [];
    const p = spec();
    const orig = p.readText;
    p.readText = (f) => { asked.push(f); return orig(f); };
    await runDoctorV2({ project: PROJ, base, planner: planOf() }, p);
    expect(asked.some((f) => /\.env/.test(f))).toBe(false);
  });
  it('the leap host check compares host names and shows them only with --show-host', async () => {
    const ws = { schema: 'nexus.workspace/1' as const, leapHost: 'registry.other.invalid' };
    const r = await runDoctorV2({ base, workspace: ws }, spec());
    expect(one(r, 'leap-host')).toMatchObject({ status: 'warn', code: 'NX-W113' });
    expect(one(r, 'leap-host').detail).not.toContain('leap-seeded');
    const s = await runDoctorV2({ base, workspace: ws, showHost: true }, spec());
    expect(one(s, 'leap-host').detail).toContain('registry.leap-seeded.invalid');
    const same = await runDoctorV2({ base, workspace: { schema: 'nexus.workspace/1', leapHost: 'Registry.Leap-Seeded.invalid' } }, spec());
    expect(one(same, 'leap-host').status).toBe('ok');
  });
  it('no .npmrc and no registry variable: NX-W111', async () => {
    const r = await runDoctorV2({ base }, fake());
    expect(one(r, 'leap-npmrc')).toMatchObject({ status: 'warn', code: 'NX-W111' });
    const e = await runDoctorV2({ base }, fake({ env: { npm_config_registry: 'x' } }));
    expect(one(e, 'leap-npmrc').status).toBe('ok');
  });
});

describe('project preflight (02 section 6)', () => {
  const run = async (probe: Fake, o: Partial<Parameters<typeof runDoctorV2>[0]> = {}, project = PROJ) => runDoctorV2({ project, base, planner: planOf(), ...o }, probe);

  it('a healthy service has no project warning or failure', async () => {
    const r = await run(projectProbe());
    const proj = r.checks.filter((c) => c.scope === 'project');
    expect(proj.map((c) => c.name)).toEqual(['project-folder', 'project-path', 'git-repo', 'git-clean', 'lockfile', 'project-npmrc', 'project-node-version', 'engines', 'dockerfile', 'scripts', 'native-toolchain', 'providers-for-path']);
    expect(proj.filter((c) => c.status !== 'ok').map((c) => [c.name, c.code])).toEqual([['providers-for-path', 'NX-W702']]);
  });
  it('dirty tree: warning NX-W204 for a dry run, failure NX-E204 when the run will write; counts only', async () => {
    const dirty = projectProbe({ run: (c, a) => (c === 'git' && a.includes('status') ? ok(' M src/secret-name.js\n?? new.txt\n?? other.txt\n') : gitOk(c, a)) });
    const dry = await run(dirty);
    expect(one(dry, 'git-clean')).toMatchObject({ status: 'warn', code: 'NX-W204', detail: '1 changed and 2 untracked file(s) (names not shown)' });
    expect(JSON.stringify(dry)).not.toContain('secret-name');
    const write = await run(dirty, { willWrite: true });
    expect(one(write, 'git-clean')).toMatchObject({ status: 'fail', code: 'NX-E204' });
  });
  it('git-repo: not a repository E201, no commit E202, dubious ownership E203; the stderr text is never printed', async () => {
    const r1 = await run(projectProbe({ run: (c, a) => (c === 'git' && a.includes('--is-inside-work-tree') ? bad('fatal: not a git repository') : undefined) }));
    expect(one(r1, 'git-repo')).toMatchObject({ status: 'fail', code: 'NX-E201' });
    const r2 = await run(projectProbe({ run: (c, a) => (c === 'git' && a.includes('--verify') ? bad('fatal: Needed a single revision') : gitOk(c, a)) }));
    expect(one(r2, 'git-repo')).toMatchObject({ status: 'fail', code: 'NX-E202' });
    const r3 = await run(projectProbe({ run: (c, a) => (c === 'git' && a.includes('--is-inside-work-tree') ? bad('fatal: detected dubious ownership in repository at /home/x') : undefined) }));
    expect(one(r3, 'git-repo')).toMatchObject({ status: 'fail', code: 'NX-E203' });
    expect(JSON.stringify(r3)).not.toContain('/home/x');
    expect(by(r3, 'git-clean')).toHaveLength(0);
  });
  it('lockfile: v1 W401, yarn/pnpm W402, none W412 (E401 with execute), unreadable E402', async () => {
    const noLock = (extra: Record<string, string> = {}): Fake => projectProbe({ files: { [`${PROJ}/package.json`]: goodFiles()[`${PROJ}/package.json`], ...extra } });
    expect(one(await run(projectProbe({ files: goodFiles({ [`${PROJ}/package-lock.json`]: '{"lockfileVersion":1}' }) })), 'lockfile')).toMatchObject({ status: 'warn', code: 'NX-W401' });
    expect(one(await run(noLock({ [`${PROJ}/yarn.lock`]: '' })), 'lockfile')).toMatchObject({ status: 'warn', code: 'NX-W402' });
    expect(one(await run(noLock()), 'lockfile')).toMatchObject({ status: 'warn', code: 'NX-W412' });
    expect(one(await run(noLock(), { execute: true }), 'lockfile')).toMatchObject({ status: 'fail', code: 'NX-E401' });
    expect(one(await run(projectProbe({ files: goodFiles({ [`${PROJ}/package-lock.json`]: '{oops' }) })), 'lockfile')).toMatchObject({ status: 'fail', code: 'NX-E402' });
    expect(one(await run(projectProbe({ files: goodFiles({ [`${PROJ}/package-lock.json`]: '{"lockfileVersion":4}' }) })), 'lockfile')).toMatchObject({ status: 'fail', code: 'NX-E402' });
  });
  it('node version: unknown E301, ambiguous E302, unsupported E303; disagreement W306; Dockerfile tag W308', async () => {
    const st = async (s: ProjectPlan['status'], current: number | null = null) => one(await run(projectProbe(), { planner: planOf({ status: s, current }) }), 'project-node-version');
    expect(await st('unknown')).toMatchObject({ status: 'fail', code: 'NX-E301' });
    expect(await st('ambiguous')).toMatchObject({ status: 'fail', code: 'NX-E302' });
    expect(await st('unsupported', 12)).toMatchObject({ status: 'fail', code: 'NX-E303' });
    expect((await st('already-target', 24)).status).toBe('ok');
    const dis = await run(projectProbe(), { planner: planOf({ warnings: ['Declared sources name different majors'] }) });
    expect(one(dis, 'engines')).toMatchObject({ status: 'warn', code: 'NX-W306' });
    const dock = await run(projectProbe(), { planner: planOf({ sources: [{ file: 'Dockerfile', kind: 'dockerfile', declared: 'lts', class: 'unusual', major: null }] }) });
    expect(one(dock, 'dockerfile')).toMatchObject({ status: 'warn', code: 'NX-W308' });
    const thrown = await run(projectProbe(), { planner: async () => { throw new Error('boom'); } });
    expect(one(thrown, 'project-node-version').status).toBe('warn');
  });
  it('project path: a UNC share fails NX-E108', async () => {
    const unc = '\\\\fileserver\\share\\svc';
    const p = fake({ platform: 'win32', dirs: [unc], files: { [`${unc}\\package.json`]: '{"name":"svc","scripts":{"test":"x"}}' }, run: gitOk });
    const r = await runDoctorV2({ project: unc, base, planner: planOf() }, p);
    expect(one(r, 'project-path')).toMatchObject({ status: 'fail', code: 'NX-E108' });
    expect(r.project).toBe('svc');
    expect(JSON.stringify(r)).not.toContain('fileserver');
  });
  it('project path: too long with long paths off fails NX-E109; long gives W305; mapped network drive W304', async () => {
    const mkPath = (n: number) => 'C:\\w\\' + 'a'.repeat(n - 5);
    const winProbe = (p: string, reg: string, drive = 'Local Fixed Disk'): Fake => fake({
      platform: 'win32', dirs: [p], files: { [`${p}\\package.json`]: '{"scripts":{"test":"x"}}', [`${p}\\package-lock.json`]: '{"lockfileVersion":3}' },
      run: (c, a) => (c === 'reg' ? ok(`    LongPathsEnabled    REG_DWORD    ${reg}\r\n`) : c === 'fsutil' ? ok(`C: - ${drive}\r\n`) : gitOk(c, a)),
    });
    const long = mkPath(250);
    expect(one(await runDoctorV2({ project: long, base, planner: planOf() }, winProbe(long, '0x0')), 'project-path')).toMatchObject({ status: 'fail', code: 'NX-E109' });
    expect(one(await runDoctorV2({ project: long, base, planner: planOf() }, winProbe(long, '0x1')), 'project-path').code).not.toBe('NX-E109');
    const mid = mkPath(190);
    expect(one(await runDoctorV2({ project: mid, base, planner: planOf() }, winProbe(mid, '0x0')), 'project-path')).toMatchObject({ status: 'warn', code: 'NX-W305' });
    const net = 'Z:\\svc';
    const rn = await runDoctorV2({ project: net, base, planner: planOf() }, winProbe(net, '0x0', 'Remote/Network Drive'));
    expect(one(rn, 'project-path')).toMatchObject({ status: 'warn', code: 'NX-W304' });
  });
  it('missing folder E101, missing package.json E102, invalid package.json E102, monorepo root W307; later checks stop', async () => {
    const miss = await run(fake({ run: gitOk }));
    expect(one(miss, 'project-folder')).toMatchObject({ status: 'fail', code: 'NX-E101' });
    expect(by(miss, 'git-repo')).toHaveLength(0);
    expect(one(await run(fake({ dirs: [PROJ] })), 'project-folder')).toMatchObject({ status: 'fail', code: 'NX-E102' });
    expect(one(await run(fake({ dirs: [PROJ], files: { [`${PROJ}/package.json`]: '{nope' } })), 'project-folder')).toMatchObject({ status: 'fail', code: 'NX-E102' });
    expect(one(await run(projectProbe({ files: goodFiles({ [`${PROJ}/lerna.json`]: '{}' }) })), 'project-folder')).toMatchObject({ status: 'warn', code: 'NX-W307' });
    expect(one(await run(projectProbe({ files: goodFiles({ [`${PROJ}/package.json`]: '{"workspaces":["a"],"scripts":{"test":"x"}}' }) })), 'project-folder').code).toBe('NX-W307');
  });
  it('scripts: no test script W701 (names only)', async () => {
    const r = await run(projectProbe({ files: goodFiles({ [`${PROJ}/package.json`]: '{"scripts":{"build":"tsc","start":"node secret.js"}}' }) }));
    expect(one(r, 'scripts')).toMatchObject({ status: 'warn', code: 'NX-W701' });
    expect(JSON.stringify(r)).not.toContain('secret.js');
  });
  it('native toolchain: missing Python or compiler on win32 gives W403; found is ok; not needed is ok', async () => {
    const win = (python: boolean, cl: boolean): Fake => fake({ platform: 'win32', dirs: ['C:\\w\\svc'], files: { 'C:\\w\\svc\\package.json': '{"scripts":{"test":"x"}}', 'C:\\w\\svc\\package-lock.json': '{"lockfileVersion":3}' }, run: (c, a) => (c === 'python' ? (python ? ok('Python 3.12\n') : bad()) : c === 'where' ? (cl ? ok('cl.exe\n') : bad()) : gitOk(c, a)) });
    const o = (p: Fake) => runDoctorV2({ project: 'C:\\w\\svc', base, planner: planOf(), nativeHints: () => ['sharp'] }, p);
    expect(one(await o(win(false, true)), 'native-toolchain')).toMatchObject({ status: 'warn', code: 'NX-W403' });
    expect(one(await o(win(true, true)), 'native-toolchain').status).toBe('ok');
    expect(one(await run(projectProbe()), 'native-toolchain').status).toBe('ok');
  });
  it('providers for the path: both ends reachable is ok, one missing is NX-W702', async () => {
    const withDocker = projectProbe({ run: (c, a) => (c === 'docker' ? ok('27\n') : gitOk(c, a)) });
    expect(one(await run(withDocker), 'providers-for-path').status).toBe('ok');
    const some = projectProbe({ platform: 'win32', env: { NVM_HOME: 'C:\\nvm' }, dirs: [PROJ, 'C:\\nvm'], files: goodFiles({ 'C:\\nvm\\v18.0.0': '' }) });
    expect(one(await run(some), 'providers-for-path').status).toBe('ok');
    const lone = projectProbe({ nodeMajor: 24 });
    expect(one(await run(lone), 'providers-for-path')).toMatchObject({ status: 'warn', code: 'NX-W702' });
  });
  it('--out inside the project fails NX-E106; outside is ok', async () => {
    expect(one(await run(projectProbe(), { out: PROJ + '/evidence' }), 'evidence-folder')).toMatchObject({ status: 'fail', code: 'NX-E106' });
    expect(one(await run(projectProbe(), { out: '/w/evidence/payments-api' }), 'evidence-folder').status).toBe('ok');
    expect(by(await run(projectProbe()), 'evidence-folder')).toHaveLength(0);
  });
});

describe('runDoctorCommand: exit codes and options', () => {
  const clean = (): Fake => projectProbe({ run: (c, a) => (c === 'docker' ? ok('27\n') : c === 'git' && a[0] === 'config' ? ok('true\n') : gitOk(c, a)), env: { NPM_CONFIG_REGISTRY: 'x' } });
  const args = (o: DoctorCommandArgs = {}): DoctorCommandArgs => ({ probe: clean(), base, planner: planOf(), workspace: null, env: {}, isTTY: false, project: PROJ, ...o });

  it('exit 0 when nothing fails', async () => {
    const r = await runDoctorCommand(args());
    expect((r.stdout as DoctorReportV2).counts.fail).toBe(0);
    expect(r.exitCode).toBe(0);
  });
  it('--fail-on warn exits 1 with a warning; without it a warning exits 0', async () => {
    const warnProbe = (): Fake => clean();
    const a = args({ probe: warnProbe(), planner: planOf({ warnings: ['disagree'] }) });
    expect((await runDoctorCommand(a)).exitCode).toBe(0);
    expect((await runDoctorCommand({ ...a, probe: warnProbe(), failOn: 'warn' })).exitCode).toBe(1);
  });
  it('any failure exits 2, and 2 wins over --fail-on warn', async () => {
    const r = await runDoctorCommand(args({ project: '/w/projects/missing', failOn: 'warn' }));
    expect(r.exitCode).toBe(2);
    expect(one(r.stdout as DoctorReportV2, 'project-folder').code).toBe('NX-E101');
    expect((await runDoctorCommand(args({ failOn: 'fail', project: '/w/projects/missing' }))).exitCode).toBe(2);
  });
  it('usage errors: bad --format, --fail-on or --color exit 2 with NX-E110 and print no report', async () => {
    for (const bad2 of [{ format: 'xml' }, { failOn: 'info' }, { color: 'rainbow' }]) {
      const r = await runDoctorCommand(args(bad2));
      expect(r.exitCode).toBe(2);
      expect(r.stdout).toBeUndefined();
      expect(r.stderr![0]).toMatch(/^NX-E110: /);
    }
  });
  it('JSON is the default; --format text and --accessible give text', async () => {
    expect((await runDoctorCommand(args())).stdout).toBeDefined();
    expect((await runDoctorCommand(args({ format: 'text' }))).stdoutText).toContain('NEXUS doctor');
    const acc = await runDoctorCommand(args({ accessible: true }));
    expect(acc.stdoutText).toContain('NEXUS doctor:');
    expect((await runDoctorCommand(args({ env: { NEXUS_ACCESSIBLE: '1' } }))).stdoutText).toContain('NEXUS doctor:');
  });
  it('the workspace file is read when none is injected (tempRoot short, leapHost compared)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-docws-'));
    const proj = path.join(dir, 'svc');
    mkdirSync(proj);
    writeFileSync(path.join(dir, 'nexus.workspace.json'), JSON.stringify({ schema: 'nexus.workspace/1', tempRoot: '/t' }));
    const r = await runDoctorCommand({ project: proj, probe: fake({ tmp: '/very/long/'.repeat(10), dirs: [proj], files: { [path.join(proj, 'package.json')]: '{}' } }), base, planner: planOf(), env: {} });
    expect(one(r.stdout as DoctorReportV2, 'temp-path-length').status).toBe('ok');
    writeFileSync(path.join(dir, 'nexus.workspace.json'), JSON.stringify({ schema: 'nexus.workspace/1', apiToken: 'x' }));
    const bad2 = await runDoctorCommand({ project: proj, probe: fake({ dirs: [proj] }), base, env: {} });
    expect(bad2.exitCode).toBe(2);
    expect(bad2.stderr![0]).toMatch(/^NX-E/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('text renderer', () => {
  const noisy = async (): Promise<DoctorReportV2> => runDoctorV2({ project: PROJ, base, planner: planOf({ warnings: ['x'] }) }, projectProbe({ platform: 'win32', run: (c, a) => (c === 'powershell.exe' ? ok('Restricted\n') : c === 'reg' ? ok('LongPathsEnabled REG_DWORD 0x0\n') : gitOk(c, a)) }));
  const facts = (isTTY: boolean, env: { NO_COLOR?: string; TERM?: string } = {}) => ({ isTTY, env });

  it('ASCII only, at most 80 columns, status words first, a Fix line under every non-OK line, a Next line last', async () => {
    const r = await noisy();
    for (const accessible of [false, true]) {
      const t = renderDoctorText(r, { accessible, color: facts(false), typedProject: PROJ });
      expect(t).toMatch(/^[\n\x20-\x7e]*$/);
      expect(t.endsWith('\n')).toBe(true);
      expect(t).not.toMatch(/\r/);
      for (const line of t.split('\n')) expect(line.length, line).toBeLessThanOrEqual(80);
      const lines = t.split('\n');
      const statusLines = lines.filter((l) => /^\s*(OK|WARN|FAIL)\s/.test(l));
      expect(statusLines.length).toBe(r.checks.length);
      const nonOk = r.checks.filter((c) => c.status !== 'ok').length;
      expect(lines.filter((l) => /^\s*Fix: /.test(l)).length).toBe(nonOk);
      expect(lines[lines.length - 2]).toMatch(/^Next: /);
    }
  });
  it('the layout of the 02 mock: headline, rule, groups, counts, Next', async () => {
    const r = await noisy();
    const t = renderDoctorText(r, { color: facts(false), typedProject: PROJ });
    const lines = t.split('\n');
    expect(lines[0]).toMatch(/^NEXUS doctor +\d+ problems to look at$/);
    expect(lines[1]).toBe('-'.repeat(77));
    expect(t).toContain('\nThis computer\n');
    expect(t).toContain('\nRegistry\n');
    expect(t).toContain('\nNode versions you can validate with\n');
    expect(t).toContain('\nThis service: payments-api\n');
    expect(t).toMatch(/\n\d+ failed, \d+ warnings, \d+ ok\. Safe to continue\.\n/);
    expect(t).toContain(`Next: nexus upgrade --project "${PROJ}"`);
    expect(lines[0].length).toBe(78);
  });
  it('Next points at the first FAIL fix when something fails', async () => {
    const r = await runDoctorV2({ project: '/w/gone', base }, fake());
    const t = renderDoctorText(r, { color: facts(false) });
    expect(t).toMatch(/Fix the FAIL lines first\./);
    expect(t).toMatch(/Next: Check the path you typed/);
  });
  it('no escape code when stdout is not a terminal, NO_COLOR is set, TERM is dumb or --color never', async () => {
    const r = await noisy();
    for (const f of [facts(false), facts(true, { NO_COLOR: '1' }), facts(true, { TERM: 'dumb' }), { ...facts(true), flag: 'never' as const }]) {
      expect(renderDoctorText(r, { color: f })).not.toContain('\u001b');
    }
    expect(JSON.stringify(r)).not.toContain('\u001b');
  });
  it('colour only on the WARN and FAIL words, and only on a colour terminal', async () => {
    const r = await noisy();
    const t = renderDoctorText(r, { color: facts(true) });
    expect(t).toContain('\u001b[1;33mWARN\u001b[0m');
    expect(t.replace(/\u001b\[[0-9;]*m/g, '')).toBe(renderDoctorText(r, { color: facts(false) }));
  });
  it('accessible mode has no rule lines and no leading alignment spaces on status lines', async () => {
    const t = renderDoctorText(await noisy(), { accessible: true, color: facts(false) });
    expect(t).not.toMatch(/^-{5,}/m);
    for (const l of t.split('\n').filter((x) => /^(OK|WARN|FAIL)\s/.test(x))) expect(l).toMatch(/^(OK|WARN|FAIL) +\S/);
    expect(t.split('\n')[0]).toMatch(/^NEXUS doctor: /);
  });
  it('headline wording', () => {
    const r = (ok2: number, warn: number, fail: number): DoctorReportV2 => ({ schema: 'nexus.doctor/1', ok: fail === 0, counts: { ok: ok2, warn, fail }, project: null, checks: [] });
    expect(headline(r(5, 0, 0))).toBe('everything looks fine');
    expect(headline(r(5, 1, 0))).toBe('1 problem to look at');
    expect(headline(r(5, 2, 0))).toBe('2 problems to look at');
    expect(headline(r(5, 2, 1))).toBe('1 to fix');
  });
  it('a very long path word is never split and the wrap stays at 78 for prose', async () => {
    const r = await noisy();
    const long = 'C:\\' + 'x'.repeat(120);
    const t = renderDoctorText(r, { color: facts(false), typedProject: long });
    expect(t).toContain(long);
    for (const l of t.split('\n')) if (!l.includes(long)) expect(l.length).toBeLessThanOrEqual(80);
  });
});

describe('the real probe (src/core/probe.ts)', () => {
  it('answers presence only, refuses other variable names, and reads only the three allowed file names', () => {
    const p = realProbe({ NVM_HOME: '/x/nvm', SECRET_THING: 'shh', NO_COLOR: '1', TERM: 'dumb' });
    expect(p.env('SECRET_THING')).toBe(true);
    expect(p.envNames('secret')).toEqual(['SECRET_THING']);
    expect(p.envIs('TERM', 'dumb')).toBe(true);
    expect(p.envPath('NVM_HOME')).toBe('/x/nvm');
    expect(p.envPath('FNM_DIR')).toBeNull();
    expect(() => p.envPath('SECRET_THING')).toThrow(/does not answer/);
    const d = mkdtempSync(path.join(tmpdir(), 'nx-probe-'));
    writeFileSync(path.join(d, '.env'), 'A=1');
    writeFileSync(path.join(d, '.env.local'), 'A=1');
    writeFileSync(path.join(d, 'other.txt'), 'x');
    writeFileSync(path.join(d, 'package.json'), '{}');
    writeFileSync(path.join(d, '.npmrc'), 'registry=x');
    expect(p.readText(path.join(d, '.env'))).toBeNull();
    expect(p.readText(path.join(d, '.env.local'))).toBeNull();
    expect(p.readText(path.join(d, 'other.txt'))).toBeNull();
    expect(p.readText(path.join(d, 'package.json'))).toBe('{}');
    expect(p.readText(path.join(d, '.npmrc'))).toBe('registry=x');
    expect(p.readText(path.join(d, 'package-lock.json'))).toBeNull();
    expect(p.isDir(d)).toBe(true);
    expect(p.listDir(d)).toContain('package.json');
    expect(p.listDir(path.join(d, 'nope'))).toBeNull();
    rmSync(d, { recursive: true, force: true });
  });
  it('run starts a fixed program without a shell and returns null for one that cannot start', () => {
    const p = realProbe({});
    expect(p.run('nexus-no-such-program-xyz', [])).toBeNull();
    const r = p.run(process.execPath, ['-e', 'process.stdout.write("hi; echo injected")']);
    expect(r).toMatchObject({ status: 0, stdout: 'hi; echo injected' });
    expect(p.run(process.execPath, ['-e', 'process.exit(3)'])?.status).toBe(3);
  });
  it('the rename probe leaves nothing behind and reports no failure in a writable folder', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'nx-probe-'));
    const r = realProbe({}).renameProbe(d);
    expect(r).toEqual({ attempts: 40, failures: 0, codes: [] });
    expect(readdirSync(d)).toEqual([]);
    expect(realProbe({}).renameProbe(path.join(d, 'missing'))).toBeNull();
    rmSync(d, { recursive: true, force: true });
  });
  it('facts about this machine are plausible', () => {
    const p = realProbe({});
    expect(p.nodeMajor()).toBeGreaterThanOrEqual(22);
    expect(p.nexusRoot().length).toBeGreaterThan(0);
    expect(existsSync(p.nexusRoot())).toBe(true);
    expect(p.fsFree(p.tmpdir())).toBeGreaterThan(0);
  });
});

describe('the real run on a real service folder', () => {
  it('checks a git repository with a lockfile, reads only the allowed files, and writes nothing in the project', async () => {
    const dir = makeRepo({
      'package.json': JSON.stringify({ name: 'svc', scripts: { test: 'node t.js' }, engines: { node: '>=18' } }),
      'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: {} }),
      'src/a.js': 'x\n',
    });
    const before = readdirSync(dir).sort();
    const r = await runDoctorCommand({ project: dir, env: {}, isTTY: false });
    const rep = r.stdout as DoctorReportV2;
    expect(one(rep, 'project-folder').status).toBe('ok');
    expect(one(rep, 'git-repo').status).toBe('ok');
    expect(one(rep, 'git-clean').status).toBe('ok');
    expect(one(rep, 'lockfile').detail).toContain('version 3');
    expect(one(rep, 'project-node-version').detail).toContain('18');
    expect(one(rep, 'scripts').status).toBe('ok');
    expect(readdirSync(dir).sort()).toEqual(before);
    expect(JSON.stringify(rep)).not.toContain(path.basename(path.dirname(dir)) + path.sep);
  });
});

describe('registerDoctorV2', () => {
  it('replaces the action of the doctor command and passes the flags to the handler', async () => {
    const program = new Command();
    program.exitOverride();
    const seen: CommandResult[] = [];
    const ctx: CliContext = { program, withAudit: (c) => c, run: async (fn) => { seen.push(await fn()); } };
    registerDoctorV2(ctx);
    expect(program.commands.map((c) => c.name())).toEqual(['doctor']);
    await program.parseAsync(['node', 'nexus', 'doctor', '--no-probes', '--format', 'text', '--accessible']);
    expect(seen[0].stdoutText).toContain('NEXUS doctor:');
    await program.parseAsync(['node', 'nexus', 'doctor', '--no-probes', '--fail-on', 'nope']);
    expect(seen[1].exitCode).toBe(2);
    const doctor = program.commands[0];
    expect(doctor.options.map((o) => o.long)).toEqual(['--project', '--format', '--fail-on', '--no-probes', '--show-host', '--out', '--accessible', '--color']);
  });
});
