import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isInside } from '../core/inside.js';
import { resolveSpawn } from '../core/spawn.js';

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

function redact(text: string): string {
  let out = text;
  for (const [key, value] of Object.entries(process.env)) {
    if (!value || value.length < 4) continue;
    if (/token|password|secret|key|proxy/i.test(key)) out = out.split(value).join('[redacted]');
  }
  return out;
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
  if (opts.out && isInside(root, opts.out)) throw new Error('Refusing to write evidence inside the project. Choose a directory outside the source tree.');
  if (!opts.execute) return { ...base, stages: notRun('execute not requested') };
  if (opts.provider === 'none') return { ...base, stages: notRun('no runtime provider available') };

  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts ?? {};
  const out = opts.out ? path.resolve(opts.out) : mkdtempSync(path.join(tmpdir(), 'nexus-validate-'));
  mkdirSync(out, { recursive: true });

  let work = root;
  let cleanup: string | null = null;
  if (opts.provider === 'docker' || opts.isolate) {
    // Copy first. docker run mounts that copy, never the real repository read-write.
    const copyRoot = opts.tempRoot ? path.resolve(opts.tempRoot) : tmpdir();
    if (opts.isolate && isInside(root, copyRoot)) throw new Error('Refusing to place the test copy inside the project. Choose a directory outside the source tree.');
    mkdirSync(copyRoot, { recursive: true });
    cleanup = mkdtempSync(path.join(copyRoot, 'nexus-validate-copy-'));
    cpSync(root, cleanup, { recursive: true, ...(opts.isolate ? { filter: (src: string) => !ISOLATE_SKIP.has(path.basename(src)) } : {}) });
    work = cleanup;
  }

  const exec = opts.exec ?? defaultExec;
  const installArgs = ['ci', ...(opts.allowScripts ? [] : ['--ignore-scripts'])];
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
        const inner = stage === 'install' ? ['npm', ...installArgs] : ['npm', 'run', stage];
        args = ['run', '--rm', '-v', `${work}:/app`, '-w', '/app', `node:${opts.node}`, ...inner];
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
        const npm = path.join(path.dirname(opts.nodeBin), process.platform === 'win32' ? 'npm.cmd' : 'npm');
        bin = npm;
        args = stage === 'install' ? installArgs : ['run', stage];
        // npm starts "node" from PATH: put the Node under test first, or the scripts would run on whatever Node NEXUS itself runs on.
        env = { ...process.env, PATH: path.dirname(opts.nodeBin) + path.delimiter + (process.env.PATH ?? '') };
      }
      const command = [bin, ...args].join(' ');
      opts.onStage?.({ stage, phase: 'start' });
      const started = Date.now();
      const result = env ? exec(bin, args, work, env) : exec(bin, args, work);
      const durationMs = Date.now() - started;
      const logFile = path.join(out, `${stage}.log`);
      writeFileSync(logFile, redact(`${result.stdout}\n${result.stderr}`), 'utf8');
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
