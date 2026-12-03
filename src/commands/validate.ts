import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isInsideReal } from '../core/inside.js';
import { redactSecrets } from '../core/egress.js';
import { resolveSpawn } from '../core/spawn.js';
import { parseNpmrc } from './doctor-v2.js';

export type StageName = 'install' | 'lint' | 'test' | 'build';
export type StageStatus = 'passed' | 'failed' | 'not-run';

export interface StageResult {
  stage: StageName;
  status: StageStatus;
  reason?: string;
  exitCode?: number;
  durationMs?: number;
  logFile?: string;
  command?: string;
}

export interface ValidateReport {
  dir: string;
  node: number;
  provider: 'docker' | 'path' | 'none';
  execute: boolean;
  warning: string;
  stages: StageResult[];
}

/** The optional fourth argument is the environment for the child (T51: the path provider puts its Node first on PATH). */
export type ExecFn = (bin: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => { status: number | null; stdout: string; stderr: string };

/** One progress event per stage (T51). Carries the stage name and result only, never output text. */
export interface StageEvent { stage: StageName; phase: 'start' | 'end'; result?: StageResult }

const STAGES: StageName[] = ['install', 'lint', 'test', 'build'];
const WARNING = 'Running a service\'s scripts runs its code. Do this only in a sandbox with synthetic data.';

const SCRIPT_ENV_KEYS = ['HOME', 'USER', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'npm_config_cache', 'NPM_CONFIG_CACHE'];

let scriptHomeDir: string | null = null;

/** An empty directory this process owns. Service scripts do not receive the operator's home. */
function isolatedScriptHome(): string {
  if (scriptHomeDir === null) scriptHomeDir = mkdtempSync(path.join(tmpdir(), 'nexus-script-home-'));
  return scriptHomeDir;
}

/** Environment for a service lint/test/build. The parent process's tokens are not copied (SEC-004). HOME and USERPROFILE point at an empty directory, so a script cannot read the operator's .npmrc or cloud credentials. */
export function scriptEnv(nodeBin: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const homes = ['HOME', 'USERPROFILE'].map((k) => base[k]).filter((v): v is string => typeof v === 'string' && v.length > 0);
  const env: NodeJS.ProcessEnv = {};
  for (const k of SCRIPT_ENV_KEYS) {
    if (k === 'HOME' || k === 'USERPROFILE') continue;
    if ((k === 'npm_config_cache' || k === 'NPM_CONFIG_CACHE') && typeof base[k] === 'string' && homes.some((h) => isInsideReal(h, base[k]!))) continue;
    if (base[k] !== undefined) env[k] = base[k];
  }
  const home = isolatedScriptHome();
  env.HOME = home;
  env.USERPROFILE = home;
  env.PATH = path.dirname(nodeBin) + path.delimiter + (base.PATH ?? '');
  return env;
}

function redact(text: string, work?: string): string {
  let out = text;
  for (const [key, value] of Object.entries(process.env)) {
    if (!value || value.length < 4) continue;
    if (/token|password|secret|key|proxy/i.test(key)) out = out.split(value).join('[redacted]');
  }
  if (work) {
    try {
      const body = readFileSync(path.join(work, '.env'), 'utf8');
      for (const line of body.split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(line);
        if (!m) continue;
        let v = m[1]!.trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        if (v.length >= 4) out = out.split(v).join('[redacted]');
      }
    } catch { /* no .env, or it cannot be read: nothing from it is logged */ }
  }
  return redactSecrets(out);
}

/** Refuse a project .npmrc that names a registry or an auth token the operator has not allow-listed (NX-W112). The token value is never included. */
function assertProjectNpmrc(dir: string): void {
  const p = path.join(dir, '.npmrc');
  if (!existsSync(p)) return;
  const facts = parseNpmrc(readFileSync(p, 'utf8'));
  if (!facts.hasRegistry && facts.authLines.length === 0) return;
  const allowed = (process.env.NEXUS_LEAP_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.length > 0);
  const hosts = facts.hosts.map((h) => h.toLowerCase());
  const outside = hosts.filter((h) => !allowed.includes(h));
  if (facts.authLines.length > 0 || hosts.length === 0 || allowed.length === 0 || outside.length > 0) {
    const shown = hosts.length > 0 ? hosts.join(', ') : 'unparsed';
    throw new Error(`NX-W112: project .npmrc sets a registry or an auth token (${shown}). Refusing to run npm. The token value is not shown.`);
  }
}

function defaultExec(bin: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): { status: number | null; stdout: string; stderr: string } {
  // A .cmd file (npm.cmd on Windows) goes through cmd.exe with checked arguments; anything else is started directly (T51).
  const spec = resolveSpawn(bin, args);
  const r = spawnSync(spec.command, spec.args, { cwd, encoding: 'utf8', shell: false, timeout: 15 * 60 * 1000, windowsVerbatimArguments: spec.windowsVerbatimArguments, ...(env ? { env } : {}) });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** True for a path segment the isolated copy leaves out. */
const ISOLATE_SKIP = new Set(['.git', 'node_modules']);

function notRun(reason: string): StageResult[] {
  return STAGES.map((stage) => ({ stage, status: 'not-run', reason }));
}

export function validateProject(dir: string, opts: {
  node: number;
  provider: 'docker' | 'path' | 'none';
  nodeBin?: string;
  execute: boolean;
  allowScripts?: boolean;
  out?: string;
  exec?: ExecFn;
  /** T51: run both providers on a temporary copy that leaves out .git and node_modules, so the real folder is never written. Default off. */
  isolate?: boolean;
  /** T51: where the temporary copy goes (a short folder on Windows). Default: the system temp folder. */
  tempRoot?: string;
  /** T51: called when a stage starts and when it ends. */
  onStage?: (e: StageEvent) => void;
}): ValidateReport {
  const root = path.resolve(dir);
  const base: Omit<ValidateReport, 'stages'> = {
    dir: root, node: opts.node, provider: opts.provider, execute: opts.execute, warning: WARNING,
  };
  if (opts.out && isInsideReal(root, opts.out)) throw new Error('Refusing to write evidence inside the project. Choose a directory outside the source tree.');
  if (!opts.execute) return { ...base, stages: notRun('execute not requested') };
  if (opts.provider === 'none') return { ...base, stages: notRun('no runtime provider available') };
  assertProjectNpmrc(root);

  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts ?? {};
  const out = opts.out ? path.resolve(opts.out) : mkdtempSync(path.join(tmpdir(), 'nexus-validate-'));
  mkdirSync(out, { recursive: true });

  let work = root;
  let cleanup: string | null = null;
  if (opts.provider === 'docker' || opts.isolate) {
    // Copy first. docker run mounts that copy, never the real repository read-write.
    const copyRoot = opts.tempRoot ? path.resolve(opts.tempRoot) : tmpdir();
    if (opts.isolate && isInsideReal(root, copyRoot)) throw new Error('Refusing to place the test copy inside the project. Choose a directory outside the source tree.');
    mkdirSync(copyRoot, { recursive: true });
    cleanup = mkdtempSync(path.join(copyRoot, 'nexus-validate-copy-'));
    cpSync(root, cleanup, { recursive: true, ...(opts.isolate ? { filter: (src: string) => !ISOLATE_SKIP.has(path.basename(src)) } : {}) });
    work = cleanup;
  }

  const exec = opts.exec ?? defaultExec;
  const pm: 'pnpm' | 'yarn' | 'npm' = existsSync(path.join(work, 'pnpm-lock.yaml'))
    ? 'pnpm'
    : existsSync(path.join(work, 'yarn.lock'))
      ? 'yarn'
      : 'npm';
  const installArgs =
    pm === 'pnpm'
      ? ['install', '--frozen-lockfile', ...(opts.allowScripts ? [] : ['--ignore-scripts'])]
      : pm === 'yarn'
        ? ['install', '--frozen-lockfile', ...(opts.allowScripts ? [] : ['--ignore-scripts'])]
        : ['ci', ...(opts.allowScripts ? [] : ['--ignore-scripts'])];
  const stages: StageResult[] = [];
  const push = (r: StageResult): void => { stages.push(r); opts.onStage?.({ stage: r.stage, phase: 'end', result: r }); };
  try {
    for (const stage of STAGES) {
      if (stage !== 'install' && !scripts[stage]) {
        push({ stage, status: 'not-run', reason: 'script not defined' });
        continue;
      }
      let bin: string;
      let args: string[];
      let env: NodeJS.ProcessEnv | undefined;
      if (opts.provider === 'docker') {
        bin = 'docker';
        const inner = stage === 'install' ? [pm, ...installArgs] : [pm, 'run', stage];
        args = ['run', '--rm', '--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '-v', `${work}:/app`, '-w', '/app', `node:${opts.node}`, ...inner];
        if (!opts.exec) {
          const probe = spawnSync('docker', ['version'], { encoding: 'utf8' });
          if (probe.status !== 0) {
            push({ stage, status: 'not-run', reason: 'no runtime provider available' });
            continue;
          }
        }
      } else {
        if (!opts.nodeBin) {
          push({ stage, status: 'not-run', reason: 'no runtime provider available' });
          continue;
        }
        const pmBin = pm === 'npm'
          ? path.join(path.dirname(opts.nodeBin), process.platform === 'win32' ? 'npm.cmd' : 'npm')
          : pm;
        bin = pmBin;
        args = stage === 'install' ? installArgs : ['run', stage];
        // npm starts "node" from PATH: put the Node under test first, or the scripts would run on whatever Node NEXUS itself runs on.
        env = scriptEnv(opts.nodeBin);
      }
      const command = [bin, ...args].join(' ');
      opts.onStage?.({ stage, phase: 'start' });
      const started = Date.now();
      const result = env ? exec(bin, args, work, env) : exec(bin, args, work);
      const durationMs = Date.now() - started;
      const logFile = path.join(out, `${stage}.log`);
      writeFileSync(logFile, redact(`${result.stdout}\n${result.stderr}`, work), 'utf8');
      const ok = result.status === 0;
      push({
        stage,
        status: ok ? 'passed' : 'failed',
        exitCode: result.status ?? undefined,
        durationMs,
        logFile,
        command,
        ...(ok ? {} : { reason: `exit ${result.status}` }),
      });
    }
  } finally {
    if (cleanup) rmSync(cleanup, { recursive: true, force: true });
  }
  return { ...base, stages };
}
