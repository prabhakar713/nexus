/**
 * `nexus doctor` v2 (T50, UX design 02-doctor.md). Wraps the existing runDoctor() (unchanged: it still returns exactly its nine checks, first and
 * byte for byte) and adds system checks and, with a project, the preflight of 02 section 6.
 *
 * Rules that never change (02 section 1): names and yes/no facts only. No environment value, no proxy address, no registry URL, no user name,
 * no auth value, no git identity value. An .npmrc is parsed in memory; only booleans, a line number and (with --show-host) a host name leave it.
 * A .env file is never read. Everything that starts another program or reads the environment goes through the injected Probe (src/core/probe.ts);
 * with noProbes no `run` call is made at all. This file imports no child_process.
 */
import path from 'node:path';
import { runDoctor, type DoctorCheck, type DoctorReport } from './doctor.js';
import { planProject, type ProjectPlan } from './project-plan.js';
import { analyseLockfile } from './deps.js';
import { renderDoctorText } from './doctor-render.js';
import type { CommandResult } from '../core/cmd.js';
import { NexusRefusal, entryFor } from '../core/error-catalogue.js';
import { configKind } from '../core/config-read.js';
import { realProbe, type Probe } from '../core/probe.js';
import { loadWorkspace, type Workspace } from '../core/workspace.js';
import { driveLetter, isUncPath, lastSegment, toPosix, winPathFindings } from '../core/winpath.js';

export type DoctorStatus = 'ok' | 'warn' | 'fail';
export interface DoctorCheckV2 {
  name: string;
  scope: 'system' | 'project';
  status: DoctorStatus;
  /** Catalogue code, or null (always null for ok). */
  code: string | null;
  detail: string;
  /** One plain sentence, or null when status is ok. */
  fix: string | null;
}
export interface DoctorReportV2 {
  schema: 'nexus.doctor/1';
  ok: boolean;
  counts: { ok: number; warn: number; fail: number };
  /** Folder name only, never the full path. */
  project: string | null;
  checks: DoctorCheckV2[];
}

export interface DoctorV2Options {
  /** The service folder, as typed. Adds the project preflight. */
  project?: string;
  /** Skip every check that starts another program (git config, reg, powershell, docker, fsutil, git status). */
  noProbes?: boolean;
  /** Print the registry host name (only that) in the leap-npmrc check. */
  showHost?: boolean;
  /** Evidence folder to test (disk space, rename probe, and refused inside the project). */
  out?: string;
  /** The coming run will use --execute: a missing lockfile is a failure (NX-E401) instead of a warning (NX-W412). */
  execute?: boolean;
  /** The coming run will write: a dirty git tree is a failure (NX-E204) instead of a warning (NX-W204). */
  willWrite?: boolean;
  /** The workspace file contents, or null when there is none. */
  workspace?: Workspace | null;
  /** Injection points for tests. Default: the real runDoctor and planProject. */
  base?: () => DoctorReport;
  planner?: (dir: string) => Promise<ProjectPlan>;
  /** Names of native-module hints in the lockfile (default: none; the real handler passes the lockfile analysis). */
  nativeHints?: () => string[];
}

const NOT_CHECKED = 'not checked (--no-probes)';
const GIB = 2 ** 30;

export function mk(name: string, scope: 'system' | 'project', status: DoctorStatus, code: string | null, detail: string, fix?: string): DoctorCheckV2 {
  if (status === 'ok') return { name, scope, status, code: null, detail, fix: null };
  const en = code ? entryFor(code) : undefined;
  return { name, scope, status, code, detail: detail || en?.title || name, fix: fix ?? en?.fix ?? (code ? `Run nexus explain ${code}.` : 'Check this by hand.') };
}

/** Add fix and code to one of the nine existing checks without changing name, status or detail. */
function fromBase(c: DoctorCheck): DoctorCheckV2 {
  let code: string | null = null;
  let fix: string | undefined;
  if (c.status !== 'ok') {
    if (c.name === 'node-version') code = 'NX-E103';
    else if (c.name === 'temp-writable') code = 'NX-E104';
    else if (c.name === 'knowledge-base' || c.name === 'parser') code = 'NX-E105';
    else if (c.name === 'git') fix = 'Install Git for Windows, or ask IT. --write needs it.';
    else if (c.name === 'npm') fix = 'Needed only for --execute, not to scan or detect.';
    else if (c.name === 'cwd-writable') fix = 'Start NEXUS in a writable folder, or give --out.';
  }
  return mk(c.name, 'system', c.status, code, c.detail, fix);
}

/** What an .npmrc holds, as facts. The text is never kept; hosts are host names from registry lines only. */
export interface NpmrcFacts { hasRegistry: boolean; hosts: string[]; authLines: number[] }

export function parseNpmrc(text: string): NpmrcFacts {
  const facts: NpmrcFacts = { hasRegistry: false, hosts: [], authLines: [] };
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t === '' || t.startsWith('#') || t.startsWith(';')) return;
    if (/^(?:\/\/[^=\s]*:)?_(?:auth|authToken|password)\s*=/i.test(t)) facts.authLines.push(i + 1);
    const m = /^(?:@[^:=\s]+:)?registry\s*=\s*(.*)$/i.exec(t);
    if (m) {
      facts.hasRegistry = true;
      const value = m[1].trim().replace(/^['"]|['"]$/g, '');
      if (/\/\/[^/@\s]+(?::[^/@\s]*)?@/.test(value)) facts.authLines.push(i + 1);
      try {
        const host = new URL(value).hostname;
        if (host) facts.hosts.push(host.toLowerCase());
      } catch { /* not a URL: no host */ }
    }
  });
  facts.authLines = [...new Set(facts.authLines)];
  return facts;
}

const isAbsoluteAnyStyle = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || isUncPath(p) || p.startsWith('/');
/** Join with the separator style of the base, so a Windows path stays a Windows path under a fake probe on another OS. */
function joinLike(base: string, name: string): string {
  return /^[A-Za-z]:|^\\\\/.test(base) || base.includes('\\') ? base.replace(/[\\/]+$/, '') + '\\' + name : path.join(base, name);
}
const gib = (b: number): string => (b / GIB).toFixed(1);
const majorOf = (name: string): number | null => { const m = /^v?(\d{1,2})\.\d+\.\d+/.exec(name); return m ? Number(m[1]) : null; };

interface Ctx {
  probe: Probe;
  noProbes: boolean;
  showHost: boolean;
  ws: Workspace | null;
  out: string | undefined;
}

/** Run a probe command, or report that probes are off. `undefined` = off, `null` = could not start. */
function runProbe(c: Ctx, cmd: string, args: string[]) {
  return c.noProbes ? undefined : c.probe.run(cmd, args);
}

export interface SystemState { longPathsEnabled: boolean; dockerOk: boolean; providerMajors: Set<number>; hosts: string[] }

export function systemChecks(c: Ctx, project: string | undefined): { checks: DoctorCheckV2[]; state: SystemState } {
  const p = c.probe;
  const win = p.platform() === 'win32';
  const out: DoctorCheckV2[] = [];
  const add = (x: DoctorCheckV2): void => { out.push(x); };
  const skipped = (name: string): void => add(mk(name, 'system', 'ok', null, NOT_CHECKED));
  const state: SystemState = { longPathsEnabled: !win, dockerOk: false, providerMajors: new Set(), hosts: [] };

  // temp-path-length
  const tmp = c.ws?.tempRoot ?? p.tmpdir();
  add(tmp.length <= 50
    ? mk('temp-path-length', 'system', 'ok', null, `the temp folder path is ${tmp.length} characters (limit 50)`)
    : mk('temp-path-length', 'system', 'warn', 'NX-W114', `the temp folder path is ${tmp.length} characters; 50 or fewer is best`));

  // nexus-path
  const nexusLen = p.nexusRoot().length;
  add(nexusLen <= 90
    ? mk('nexus-path', 'system', 'ok', null, `the NEXUS folder path is ${nexusLen} characters (limit 90)`)
    : mk('nexus-path', 'system', 'warn', 'NX-W102', `the NEXUS folder path is ${nexusLen} characters; 90 or fewer is best`));

  // windows-long-paths
  if (win) {
    const r = runProbe(c, 'reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', '/v', 'LongPathsEnabled']);
    if (r === undefined) skipped('windows-long-paths');
    else if (r === null) add(mk('windows-long-paths', 'system', 'ok', null, 'not checked (reg could not be started); treated as off'));
    else {
      const m = /LongPathsEnabled\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(r.stdout);
      const on = r.status === 0 && m !== null && parseInt(m[1], 16) !== 0;
      state.longPathsEnabled = on;
      add(on ? mk('windows-long-paths', 'system', 'ok', null, 'Windows long paths are on') : mk('windows-long-paths', 'system', 'warn', 'NX-W101', 'Windows long paths are off'));
    }
  }

  // git config checks (one run per setting; only "set or not set" or a fixed word ever leaves)
  const gitConfig = (key: string) => runProbe(c, 'git', ['config', '--get', key]);
  {
    const r = gitConfig('core.longpaths');
    if (r === undefined) skipped('git-longpaths');
    else if (r === null) add(mk('git-longpaths', 'system', 'ok', null, 'not checked (git could not be started)'));
    else if (r.stdout.trim().toLowerCase() === 'true') add(mk('git-longpaths', 'system', 'ok', null, 'git core.longpaths is on'));
    else if (win) add(mk('git-longpaths', 'system', 'warn', 'NX-W103', 'git core.longpaths is not enabled'));
    else add(mk('git-longpaths', 'system', 'ok', null, 'git core.longpaths is not needed on this system'));
  }
  {
    const n = gitConfig('user.name');
    if (n === undefined) skipped('git-identity');
    else if (n === null) add(mk('git-identity', 'system', 'ok', null, 'not checked (git could not be started)'));
    else {
      const e = gitConfig('user.email');
      const nameSet = n.status === 0 && n.stdout.trim() !== '';
      const mailSet = e !== undefined && e !== null && e.status === 0 && e.stdout.trim() !== '';
      if (nameSet && mailSet) add(mk('git-identity', 'system', 'ok', null, 'git user.name and user.email are set (values not shown)'));
      else add(mk('git-identity', 'system', 'warn', 'NX-W104', `git ${[!nameSet ? 'user.name' : '', !mailSet ? 'user.email' : ''].filter(Boolean).join(' and ')} ${nameSet || mailSet ? 'is' : 'are'} not set (needed for --commit)`));
    }
  }
  {
    const r = gitConfig('core.autocrlf');
    if (r === undefined) skipped('git-autocrlf');
    else if (r === null) add(mk('git-autocrlf', 'system', 'ok', null, 'not checked (git could not be started)'));
    else {
      const v = r.stdout.trim().toLowerCase();
      if (v === 'true' || v === 'input' || v === 'false') add(mk('git-autocrlf', 'system', 'ok', null, `git core.autocrlf is ${v}`));
      else if (win) add(mk('git-autocrlf', 'system', 'warn', 'NX-W105', 'git core.autocrlf is not set'));
      else add(mk('git-autocrlf', 'system', 'ok', null, 'git core.autocrlf is not set (not needed on this system)'));
    }
  }

  // execution-policy
  if (win) {
    const r = runProbe(c, 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy']);
    if (r === undefined) skipped('execution-policy');
    else if (r === null || r.status !== 0) add(mk('execution-policy', 'system', 'ok', null, 'not checked (PowerShell did not answer)'));
    else {
      const v = r.stdout.trim().split(/\r?\n/)[0] ?? '';
      const word = /^(RemoteSigned|Unrestricted|Bypass|Restricted|AllSigned|Undefined|Default)$/i.test(v) ? v : 'unknown';
      if (/^(Restricted|AllSigned)$/i.test(word)) add(mk('execution-policy', 'system', 'warn', 'NX-W106', `PowerShell may block npm scripts (policy is ${word})`));
      else add(mk('execution-policy', 'system', 'ok', null, `PowerShell execution policy is ${word}`));
    }
  }

  // leap-npmrc and leap-host
  {
    const files: string[] = [];
    if (project !== undefined) files.push(joinLike(project, '.npmrc'));
    files.push(joinLike(p.homedir(), '.npmrc'));
    const rc = p.envPath('NPM_CONFIG_USERCONFIG');
    if (rc) files.push(rc);
    let found = 0;
    let hasRegistry = false;
    const hosts: string[] = [];
    for (const f of [...new Set(files)]) {
      const t = p.readText(f);
      if (t === null) continue;
      found++;
      const facts = parseNpmrc(t);
      if (facts.hasRegistry) hasRegistry = true;
      hosts.push(...facts.hosts);
    }
    const envRegistry = p.env('NPM_CONFIG_REGISTRY') || p.env('npm_config_registry');
    state.hosts = [...new Set(hosts)];
    if (hasRegistry) {
      add(mk('leap-npmrc', 'system', 'ok', null, `an .npmrc with a registry setting was found (yes)${c.showHost && state.hosts.length ? `; registry host: ${state.hosts.join(', ')}` : ''}`));
    } else if (envRegistry) {
      add(mk('leap-npmrc', 'system', 'ok', null, 'a registry setting is given by an environment variable (name only)'));
    } else {
      add(mk('leap-npmrc', 'system', 'warn', 'NX-W111', found > 0 ? `${found} .npmrc file(s) found, but none has a registry setting` : 'no .npmrc registry setting found'));
    }
    const leap = c.ws?.leapHost;
    if (leap && state.hosts.length > 0) {
      const same = state.hosts.every((h) => h === leap.toLowerCase());
      add(same
        ? mk('leap-host', 'system', 'ok', null, 'the registry host matches the configured LEAP host: yes')
        : mk('leap-host', 'system', 'warn', 'NX-W113', `the registry host does not match the configured LEAP host: no${c.showHost ? ` (registry host: ${state.hosts.join(', ')}; leapHost: ${leap})` : ''}`));
    }
  }

  // docker (needed before node-providers)
  {
    const r = runProbe(c, 'docker', ['version', '--format', '{{.Server.Version}}']);
    if (r === undefined) skipped('docker');
    else if (r !== null && r.status === 0 && r.stdout.trim() !== '') { state.dockerOk = true; add(mk('docker', 'system', 'ok', null, 'the docker server answers')); }
    else add(mk('docker', 'system', 'warn', 'NX-W108', 'docker is not installed or its server is not running'));
  }

  // node-providers
  {
    const labels = new Map<number, string[]>();
    const note = (major: number | null, label: string): void => {
      if (major === null) return;
      const l = labels.get(major) ?? [];
      if (!l.includes(label)) l.push(label);
      labels.set(major, l);
    };
    note(p.nodeMajor(), 'this Node');
    const nvm = p.envPath('NVM_HOME');
    if (nvm) for (const n of p.listDir(nvm) ?? []) note(majorOf(n), 'nvm-windows');
    const fnm = p.envPath('FNM_DIR');
    if (fnm) for (const n of p.listDir(joinLike(fnm, 'node-versions')) ?? []) note(majorOf(n), 'fnm');
    const volta = p.envPath('VOLTA_HOME');
    const voltaPresent = !!volta && p.exists(volta);
    for (const [k, file] of Object.entries(c.ws?.nodeBins ?? {})) if (p.exists(file)) note(Number(k), 'portable');
    const others = [...labels.keys()].filter((m) => m !== p.nodeMajor());
    for (const m of labels.keys()) state.providerMajors.add(m);
    const parts = [...labels.entries()].sort((a, b) => a[0] - b[0]).map(([m, l]) => `${m} (${l.join(', ')})`);
    if (voltaPresent) parts.push('volta (versions not listed)');
    if (state.dockerOk) parts.push('docker (any version)');
    const none = others.length === 0 && !voltaPresent && !state.dockerOk;
    add(none
      ? mk('node-providers', 'system', 'warn', 'NX-W107', `only the Node that runs NEXUS was found: ${parts.join(', ')}`)
      : mk('node-providers', 'system', 'ok', null, `can validate with: ${parts.join(', ')}`));
    if (voltaPresent) state.providerMajors.add(-1);
  }

  // disk-space
  {
    const targets: string[] = [tmp];
    if (c.out && p.exists(c.out)) targets.push(c.out);
    const frees = targets.map((t) => p.fsFree(t)).filter((x): x is number => x !== null);
    if (frees.length === 0) add(mk('disk-space', 'system', 'ok', null, 'not checked (free space is unknown here)'));
    else {
      const min = Math.min(...frees);
      if (min >= 2 * GIB) add(mk('disk-space', 'system', 'ok', null, `${gib(min)} GiB free (at least 2 GiB needed)`));
      else if (min >= 0.5 * GIB) add(mk('disk-space', 'system', 'warn', 'NX-W109', `only ${gib(min)} GiB free; 2 GiB or more is best`));
      else add(mk('disk-space', 'system', 'fail', 'NX-E104', `only ${gib(min)} GiB free; NEXUS needs at least 0.5 GiB`));
    }
  }

  // rename-probe
  {
    const dir = c.out && p.exists(c.out) ? c.out : tmp;
    const r = p.renameProbe(dir);
    if (r === null) add(mk('rename-probe', 'system', 'ok', null, 'not checked (a test folder could not be created)'));
    else if (r.failures === 0) add(mk('rename-probe', 'system', 'ok', null, `${r.attempts} of ${r.attempts} replace-by-rename attempts worked`));
    else add(mk('rename-probe', 'system', 'warn', 'NX-W110', `${r.failures} of ${r.attempts} replace-by-rename attempts failed${r.codes.length ? ` (${r.codes.join(', ')})` : ''}`));
  }

  // console (information only)
  {
    const noColor = p.env('NO_COLOR');
    const dumb = p.envIs('TERM', 'dumb');
    const tty = p.isTTY();
    const colour = tty && !noColor && !dumb ? 'on' : `off (${!tty ? 'not a terminal' : noColor ? 'NO_COLOR is set' : 'TERM is dumb'})`;
    let page = '';
    if (win) {
      const r = runProbe(c, 'cmd.exe', ['/d', '/c', 'chcp']);
      const m = r ? /(\d{3,5})\s*$/.exec(r.stdout.trim()) : null;
      if (m) page = `; code page ${m[1]}`;
    }
    add(mk('console', 'system', 'ok', null, `terminal: ${tty ? 'yes' : 'no'}; colour ${colour}${p.env('WT_SESSION') ? '; Windows Terminal' : ''}${page}`));
  }

  // ai-cli (optional; never blocks deterministic offline scans)
  if (!c.noProbes) {
    const r = runProbe(c, 'claude', ['--version']);
    if (r && r.status === 0) {
      add(mk('ai-cli', 'system', 'ok', null, `claude CLI available (${r.stdout.trim() || 'ok'})`));
    } else {
      add(mk('ai-cli', 'system', 'warn', null, 'claude CLI not found on PATH (optional for AI hand-off)', 'Install Claude Code CLI or set nexus.aiTarget to "chat" in VS Code'));
    }
  }
  return { checks: out, state };
}

function sameFolderOrInside(parent: string, child: string): boolean {
  const norm = (x: string) => toPosix(x).replace(/\/+$/, '').toLowerCase();
  const a = norm(parent);
  const b = norm(child);
  return b === a || b.startsWith(a + '/');
}

export async function projectChecks(c: Ctx, typed: string, state: SystemState, o: DoctorV2Options): Promise<DoctorCheckV2[]> {
  const p = c.probe;
  const win = p.platform() === 'win32';
  const abs = isAbsoluteAnyStyle(typed) ? typed : path.resolve(typed);
  const name = lastSegment(abs) || 'project';
  const out: DoctorCheckV2[] = [];
  const add = (x: DoctorCheckV2): void => { out.push(x); };
  const skipped = (n: string): void => add(mk(n, 'project', 'ok', null, NOT_CHECKED));

  // project-folder
  let pkgText: string | null = null;
  let folderOk = false;
  if (!p.exists(abs) || !p.isDir(abs)) {
    add(mk('project-folder', 'project', 'fail', 'NX-E101', `the folder "${name}" does not exist`));
  } else {
    const pkgPath = joinLike(abs, 'package.json');
    pkgText = p.readText(pkgPath);
    let pkg: unknown = null;
    if (pkgText === null && configKind(pkgPath) === 'symlink') add(mk('project-folder', 'project', 'fail', 'NX-E102', 'package.json is a symbolic link and was not read', 'Put the real package.json in the project. NEXUS does not follow a link.'));
    else if (pkgText === null) add(mk('project-folder', 'project', 'fail', 'NX-E102', `there is no package.json in "${name}"`));
    else {
      try { pkg = JSON.parse(pkgText.charCodeAt(0) === 0xfeff ? pkgText.slice(1) : pkgText); } catch { pkg = undefined; }
      if (pkg === undefined || pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) add(mk('project-folder', 'project', 'fail', 'NX-E102', 'package.json is not valid JSON'));
      else {
        folderOk = true;
        const mono = (pkg as { workspaces?: unknown }).workspaces !== undefined || p.exists(joinLike(abs, 'lerna.json')) || p.exists(joinLike(abs, 'pnpm-workspace.yaml'));
        add(mono ? mk('project-folder', 'project', 'warn', 'NX-W307', `"${name}" looks like a monorepo root`) : mk('project-folder', 'project', 'ok', null, `the folder "${name}" has a package.json`));
        pkgText = JSON.stringify(pkg);
      }
    }
  }

  // project-path (pure on the string; the drive type is a probe)
  {
    let driveKind: 'local' | 'network' | 'unknown' | undefined;
    const d = driveLetter(abs);
    if (win && d !== null && !c.noProbes) {
      const r = p.run('fsutil', ['fsinfo', 'drivetype', `${d.toUpperCase()}:`]);
      driveKind = r && r.status === 0 ? (/remote|network/i.test(r.stdout) ? 'network' : 'local') : 'unknown';
    }
    const findings = winPathFindings(abs, { platform: p.platform(), longPathsEnabled: state.longPathsEnabled, ...(driveKind ? { driveKind } : {}) });
    if (findings.length === 0) add(mk('project-path', 'project', 'ok', null, `the project path is ${abs.length} characters and local`));
    else for (const f of findings) add(mk('project-path', 'project', f.status, f.code, f.detail));
  }

  // evidence folder (only when --out is given)
  if (c.out) {
    if (sameFolderOrInside(abs, c.out)) add(mk('evidence-folder', 'project', 'fail', 'NX-E106', 'the evidence folder is inside the project'));
    else add(mk('evidence-folder', 'project', 'ok', null, p.exists(c.out) ? 'the evidence folder is outside the project' : 'the evidence folder does not exist yet; it is created when needed'));
  }
  if (!folderOk) return out;

  // git-repo and git-clean
  {
    const r = runProbe(c, 'git', ['-C', abs, 'rev-parse', '--is-inside-work-tree']);
    let repoOk = false;
    if (r === undefined) skipped('git-repo');
    else if (r === null) add(mk('git-repo', 'project', 'warn', null, 'could not check the git repository (git could not be started)', 'Install git, then run doctor again.'));
    else if (r.status === 0 && r.stdout.trim() === 'true') {
      const h = runProbe(c, 'git', ['-C', abs, 'rev-parse', '--verify', 'HEAD']);
      if (h && h.status !== 0) add(mk('git-repo', 'project', 'fail', 'NX-E202', 'the repository has no commit yet'));
      else { repoOk = true; add(mk('git-repo', 'project', 'ok', null, 'a git repository with at least one commit')); }
    } else if (/dubious ownership/i.test(r.stderr)) add(mk('git-repo', 'project', 'fail', 'NX-E203', 'git does not trust the owner of this folder'));
    else add(mk('git-repo', 'project', 'fail', 'NX-E201', 'this folder is not a git repository'));
    if (repoOk) {
      const s = runProbe(c, 'git', ['-C', abs, 'status', '--porcelain']);
      if (s && s.status === 0) {
        const lines = s.stdout.split(/\r?\n/).filter((l) => l.trim() !== '');
        const untracked = lines.filter((l) => l.startsWith('??')).length;
        const changed = lines.length - untracked;
        if (lines.length === 0) add(mk('git-clean', 'project', 'ok', null, 'the git tree is clean'));
        else {
          const detail = `${changed} changed and ${untracked} untracked file(s) (names not shown)`;
          add(o.willWrite ? mk('git-clean', 'project', 'fail', 'NX-E204', detail) : mk('git-clean', 'project', 'warn', 'NX-W204', detail));
        }
      } else add(mk('git-clean', 'project', 'warn', null, 'the git tree state could not be read', 'Run git status yourself.'));
    }
  }

  // lockfile
  {
    const lockPath = joinLike(abs, 'package-lock.json');
    const lockText = p.readText(lockPath);
    if (lockText === null && configKind(lockPath) === 'symlink') add(mk('lockfile', 'project', 'fail', 'NX-E402', 'package-lock.json is a symbolic link and was not read', 'Put the real lockfile in the project. NEXUS does not follow a link.'));
    else if (lockText !== null) {
      let v: unknown;
      try { const j = JSON.parse(lockText.charCodeAt(0) === 0xfeff ? lockText.slice(1) : lockText) as unknown; v = j !== null && typeof j === 'object' && !Array.isArray(j) ? (j as { lockfileVersion?: unknown }).lockfileVersion : undefined; } catch { v = undefined; }
      if (v === 1) add(mk('lockfile', 'project', 'warn', 'NX-W401', 'lockfile version 1: engines are unknown, nothing is proven'));
      else if (v === 2 || v === 3) add(mk('lockfile', 'project', 'ok', null, `package-lock.json version ${v}`));
      else add(mk('lockfile', 'project', 'fail', 'NX-E402', 'package-lock.json cannot be read or has a version NEXUS does not read'));
    } else if (p.exists(joinLike(abs, 'yarn.lock')) || p.exists(joinLike(abs, 'pnpm-lock.yaml'))) {
      add(mk('lockfile', 'project', 'warn', 'NX-W402', 'a yarn or pnpm lockfile: validate supports npm only'));
    } else if (o.execute) add(mk('lockfile', 'project', 'fail', 'NX-E401', 'there is no package-lock.json'));
    else add(mk('lockfile', 'project', 'warn', 'NX-W412', 'there is no package-lock.json'));
  }

  // project-npmrc
  {
    const npmrcPath = joinLike(abs, '.npmrc');
    const t = p.readText(npmrcPath);
    if (t === null && configKind(npmrcPath) === 'symlink') add(mk('project-npmrc', 'project', 'warn', null, 'project .npmrc is a symbolic link and was not read', 'Put the real .npmrc in the project, or remove the link. NEXUS does not follow it.'));
    else if (t === null) add(mk('project-npmrc', 'project', 'ok', null, 'no .npmrc in the project'));
    else {
      const f = parseNpmrc(t);
      if (f.authLines.length > 0) add(mk('project-npmrc', 'project', 'warn', 'NX-W112', `project .npmrc contains an auth line at line ${f.authLines[0]} (value not shown)`));
      else add(mk('project-npmrc', 'project', 'ok', null, 'the project .npmrc has no auth line'));
    }
  }

  // node-version, engines, dockerfile (from the plan)
  let plan: ProjectPlan | null = null;
  try { plan = await (o.planner ?? planProject)(abs); } catch { plan = null; }
  if (plan === null) {
    add(mk('project-node-version', 'project', 'warn', null, 'the declared Node version could not be read', 'Run nexus plan on the folder to see why.'));
  } else {
    const st = plan.status;
    if (st === 'ok') add(mk('project-node-version', 'project', 'ok', null, `Node ${plan.current} is declared`));
    else if (st === 'already-target') add(mk('project-node-version', 'project', 'ok', null, `Node ${plan.current} is declared: already on the target`));
    else add(mk('project-node-version', 'project', 'fail', st === 'unknown' ? 'NX-E301' : st === 'ambiguous' ? 'NX-E302' : 'NX-E303', st === 'unknown' ? 'no Node version is declared' : st === 'ambiguous' ? 'a declared Node version names no single major' : `the lowest declared major is ${plan.current}`));
    add(plan.warnings.length > 0 && (st === 'ok' || st === 'already-target' || st === 'unsupported')
      ? mk('engines', 'project', 'warn', 'NX-W306', 'declared Node versions disagree between files')
      : mk('engines', 'project', 'ok', null, 'the declared Node versions agree'));
    const dock = plan.sources.filter((s) => s.kind === 'dockerfile');
    if (dock.length === 0) add(mk('dockerfile', 'project', 'ok', null, 'no Dockerfile Node tag found'));
    else if (dock.some((s) => s.major === null)) add(mk('dockerfile', 'project', 'warn', 'NX-W308', 'a Dockerfile Node tag is not a plain major'));
    else add(mk('dockerfile', 'project', 'ok', null, 'the Dockerfile Node tag is a plain major'));
  }

  // scripts (names only)
  {
    let scripts: Record<string, unknown> = {};
    try { const pj = JSON.parse(pkgText ?? '{}') as { scripts?: unknown }; if (pj.scripts && typeof pj.scripts === 'object' && !Array.isArray(pj.scripts)) scripts = pj.scripts as Record<string, unknown>; } catch { /* none */ }
    const names = ['test', 'build', 'lint'].filter((n) => typeof scripts[n] === 'string');
    add(names.includes('test')
      ? mk('scripts', 'project', 'ok', null, `scripts found: ${names.join(', ')}`)
      : mk('scripts', 'project', 'warn', 'NX-W701', `no test script (found: ${names.length ? names.join(', ') : 'none'})`));
  }

  // native-toolchain
  {
    let hints: string[] = [];
    try { hints = o.nativeHints ? o.nativeHints() : []; } catch { hints = []; }
    if (hints.length === 0 || !win) add(mk('native-toolchain', 'project', 'ok', null, hints.length === 0 ? 'no native modules found: no build tools needed' : 'native modules found; the build-tool check is for Windows only'));
    else {
      const py = runProbe(c, 'python', ['--version']);
      const cl = runProbe(c, 'where', ['cl']);
      if (py === undefined || cl === undefined) skipped('native-toolchain');
      else {
        const okPy = py !== null && py.status === 0;
        const okCl = cl !== null && cl.status === 0;
        add(okPy && okCl ? mk('native-toolchain', 'project', 'ok', null, 'Python and a C++ compiler were found') : mk('native-toolchain', 'project', 'warn', 'NX-W403', `native modules found, but ${[!okPy ? 'Python' : '', !okCl ? 'the C++ compiler' : ''].filter(Boolean).join(' and ')} was not found`));
      }
    }
  }

  // providers-for-path
  if (plan && plan.current !== null) {
    const need = [plan.current, plan.target];
    const canAny = (m: number): boolean => state.dockerOk || state.providerMajors.has(m) || state.providerMajors.has(-1);
    const missing = [...new Set(need)].filter((m) => !canAny(m));
    add(missing.length === 0
      ? mk('providers-for-path', 'project', 'ok', null, `Node ${plan.current} and ${plan.target} can both be run`)
      : mk('providers-for-path', 'project', 'warn', 'NX-W702', `no way found to run Node ${missing.join(' and ')}`));
  } else {
    add(mk('providers-for-path', 'project', 'ok', null, 'not checked (the declared Node version is not known)'));
  }
  return out;
}

export async function runDoctorV2(opts: DoctorV2Options, probe: Probe): Promise<DoctorReportV2> {
  const base = (opts.base ?? runDoctor)();
  const checks: DoctorCheckV2[] = base.checks.map(fromBase);
  const ws = opts.workspace ?? null;
  const c: Ctx = { probe, noProbes: opts.noProbes === true, showHost: opts.showHost === true, ws, out: opts.out };
  const sys = systemChecks(c, opts.project === undefined ? undefined : (isAbsoluteAnyStyle(opts.project) ? opts.project : path.resolve(opts.project)));
  checks.push(...sys.checks);
  let projectName: string | null = null;
  if (opts.project !== undefined) {
    projectName = lastSegment(isAbsoluteAnyStyle(opts.project) ? opts.project : path.resolve(opts.project)) || null;
    checks.push(...await projectChecks(c, opts.project, sys.state, opts));
  }
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const k of checks) counts[k.status]++;
  return { schema: 'nexus.doctor/1', ok: counts.fail === 0, counts, project: projectName, checks };
}

export interface DoctorCommandArgs {
  project?: string;
  /** json (default) or text. */
  format?: string;
  /** fail (default) or warn. */
  failOn?: string;
  noProbes?: boolean;
  showHost?: boolean;
  out?: string;
  /** Accessible text view (also set by NEXUS_ACCESSIBLE=1). Implies --format text unless a format was given. */
  accessible?: boolean;
  /** auto (default), never or always. */
  color?: string;
  isTTY?: boolean;
  env?: { NO_COLOR?: string; TERM?: string; NEXUS_ACCESSIBLE?: string; NEXUS_NO_PROBES?: string };
  execute?: boolean;
  willWrite?: boolean;
  /** Injection points for tests. */
  probe?: Probe;
  workspace?: Workspace | null;
  base?: () => DoctorReport;
  planner?: (dir: string) => Promise<ProjectPlan>;
  nativeHints?: () => string[];
}

const refuse = (code: string, detail: string): CommandResult => ({ exitCode: 2, stderr: new NexusRefusal(code, detail).message.split('\n') });

/**
 * The handler of `nexus doctor` (T50). JSON stays the default and only gains fields; --format text is the human view.
 * Exit: 0 no FAIL (and no WARN with --fail-on warn); 1 --fail-on warn with a warning; 2 any FAIL or a usage error. 2 wins.
 */
export async function runDoctorCommand(args: DoctorCommandArgs = {}): Promise<CommandResult> {
  const env = args.env ?? { NO_COLOR: process.env.NO_COLOR, TERM: process.env.TERM, NEXUS_ACCESSIBLE: process.env.NEXUS_ACCESSIBLE, NEXUS_NO_PROBES: process.env.NEXUS_NO_PROBES };
  const accessible = args.accessible === true || env.NEXUS_ACCESSIBLE === '1';
  const format = args.format ?? (accessible ? 'text' : 'json');
  if (format !== 'json' && format !== 'text') return refuse('NX-E110', `--format must be json or text, not "${String(format).slice(0, 20).replace(/[^\x20-\x7e]/g, '?')}".`);
  const failOn = args.failOn ?? 'fail';
  if (failOn !== 'fail' && failOn !== 'warn') return refuse('NX-E110', '--fail-on must be warn or fail.');
  const color = args.color ?? 'auto';
  if (color !== 'auto' && color !== 'never' && color !== 'always') return refuse('NX-E110', '--color must be auto, never or always.');

  const probe = args.probe ?? realProbe();
  let workspace: Workspace | null;
  if (args.workspace !== undefined) workspace = args.workspace;
  else {
    try {
      const start = args.project !== undefined ? path.resolve(args.project) : process.cwd();
      workspace = loadWorkspace(probe.exists(start) ? start : process.cwd())?.workspace ?? null;
    } catch (e) {
      if (e instanceof NexusRefusal) return { exitCode: 2, stderr: e.message.split('\n') };
      throw e;
    }
  }
  const abs = args.project !== undefined ? path.resolve(args.project) : undefined;
  const nativeHints = args.nativeHints ?? (abs !== undefined ? () => analyseLockfile(abs, 24).nativeHints : undefined);
  const report = await runDoctorV2({
    ...(args.project !== undefined ? { project: args.project } : {}),
    ...(args.noProbes || env.NEXUS_NO_PROBES === '1' ? { noProbes: true } : {}),
    ...(args.showHost ? { showHost: true } : {}),
    ...(args.out !== undefined ? { out: args.out } : {}),
    ...(args.execute ? { execute: true } : {}),
    ...(args.willWrite ? { willWrite: true } : {}),
    workspace,
    ...(args.base ? { base: args.base } : {}),
    ...(args.planner ? { planner: args.planner } : {}),
    ...(nativeHints ? { nativeHints } : {}),
  }, probe);
  const exitCode: 0 | 1 | 2 = report.counts.fail > 0 ? 2 : failOn === 'warn' && report.counts.warn > 0 ? 1 : 0;
  if (format === 'text') {
    const text = renderDoctorText(report, { accessible, color: { isTTY: args.isTTY ?? probe.isTTY(), env, flag: color }, ...(args.project !== undefined ? { typedProject: args.project } : {}) });
    return { exitCode, stdoutText: text };
  }
  return { exitCode, stdout: report };
}
