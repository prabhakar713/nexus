/**
 * Isolated Node.js Runtime & Hardened Container Execution Engine (Task 7).
 *
 * Security invariants:
 *  - Never executes untrusted project scripts directly on the host with host credentials.
 *  - Container runs use non-root UID/GID (`65534:65534`), `--cap-drop=ALL`,
 *    `--security-opt=no-new-privileges:true`, `--network=none` (unless explicitly overridden),
 *    CPU/memory/PID limits, and NEVER mount `/var/run/docker.sock` or `--privileged`.
 *  - Redacts secrets from all captured stdout/stderr logs.
 */

import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';
import { scriptEnv } from '../commands/validate.js';

function sanitizeRuntimeLog(text: string): string {
  let out = redactSecrets(text);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && v.length >= 8 && /token|password|secret|key/i.test(k)) {
      out = out.split(v).join('[redacted]');
    }
  }
  return out.slice(0, 8192);
}

export const SUPPORTED_VALIDATION_MAJORS = [14, 16, 18, 20, 22, 24] as const;
export type SupportedValidationMajor = (typeof SUPPORTED_VALIDATION_MAJORS)[number];

export interface ContainerRuntimeSpec {
  major: number;
  image: string;
  eolLegacyTestOnly: boolean;
}

export function resolveRuntimeImage(major: number): ContainerRuntimeSpec {
  if (!Number.isInteger(major) || major < 14 || major > 26) {
    throw new Error(`Unsupported Node.js runtime major for isolated validation: ${major}`);
  }
  const eolLegacyTestOnly = major === 14 || major === 16;
  const tag = major === 14 || major === 16 ? `${major}-bullseye-slim` : `${major}-bookworm-slim`;
  return { major, image: `node:${tag}`, eolLegacyTestOnly };
}

export interface IsolatedExecOptions {
  workspaceDir: string;
  major: number;
  command: string[];
  provider?: 'docker' | 'isolated-host';
  nodeBin?: string;
  cpus?: string;
  memoryMb?: number;
  pidsLimit?: number;
  timeoutMs?: number;
  allowNetwork?: boolean;
  readOnlySource?: boolean;
  signal?: AbortSignal;
  runner?: ContainerCommandRunner;
}

export interface IsolatedExecResult {
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  environmentFailure: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  dockerArgs?: string[];
}

export interface ContainerCommandRunner {
  exec(
    bin: string,
    args: string[],
    opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
  ): Promise<{ exitCode: number | null; timedOut: boolean; cancelled: boolean; spawnError?: string; stdout: string; stderr: string }>;
}

/** Build hardened `docker run` arguments. Rejects any attempt to mount docker.sock or use privileged mode. */
export function buildHardenedDockerArgs(opts: {
  workspaceDir: string;
  image: string;
  command: string[];
  cpus?: string;
  memoryMb?: number;
  pidsLimit?: number;
  allowNetwork?: boolean;
  readOnlySource?: boolean;
}): string[] {
  const absWork = path.resolve(opts.workspaceDir);
  if (absWork.includes('docker.sock')) {
    throw new Error('Security violation: refusing to mount docker.sock.');
  }
  const mountMode = opts.readOnlySource ? 'ro' : 'rw';
  const args = [
    'run',
    '--rm',
    '--init',
    '--user', '65534:65534',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--cpus', opts.cpus ?? '1.0',
    '--memory', `${opts.memoryMb ?? 1024}m`,
    '--pids-limit', String(opts.pidsLimit ?? 128),
    '--network', opts.allowNetwork ? 'bridge' : 'none',
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '-v', `${absWork}:/workspace:${mountMode}`,
    '-w', '/workspace',
    '-e', 'HOME=/tmp',
    '-e', 'NPM_CONFIG_CACHE=/tmp/.npm',
    opts.image,
    ...opts.command,
  ];
  return args;
}

export const defaultContainerRunner: ContainerCommandRunner = {
  exec(bin, args, opts) {
    return new Promise((resolve) => {
      if (opts.signal?.aborted) {
        resolve({ exitCode: null, timedOut: false, cancelled: true, stdout: '', stderr: 'Cancelled via AbortSignal' });
        return;
      }
      const child = spawn(bin, args, {
        cwd: opts.cwd,
        env: opts.env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let cancelled = false;
      let spawnError: string | undefined;

      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < 32768) stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < 32768) stderr += d.toString('utf8');
      });

      const onAbort = () => {
        cancelled = true;
        child.kill('SIGKILL');
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, opts.timeoutMs);

      child.on('error', (err) => {
        spawnError = err.message;
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve({ exitCode: code, timedOut, cancelled, ...(spawnError ? { spawnError } : {}), stdout, stderr });
      });
    });
  },
};

/** Symlink-safe copy of project into an isolated temp workspace (skips node_modules, .git, and symlinks). */
export function copyToIsolatedWorkspace(sourceDir: string): string {
  const absSrc = path.resolve(sourceDir);
  const dest = mkdtempSync(path.join(os.tmpdir(), 'nexus-isolated-val-'));

  const copyTree = (src: string, dst: string): void => {
    mkdirSync(dst, { recursive: true });
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const s = path.join(src, entry.name);
      const d = path.join(dst, entry.name);
      const st = lstatSync(s);
      if (st.isSymbolicLink()) continue; // Symlink escape protection
      if (st.isDirectory()) copyTree(s, d);
      else if (st.isFile()) copyFileSync(s, d);
    }
  };
  copyTree(absSrc, dest);
  return dest;
}

export function cleanupIsolatedWorkspace(workspaceDir: string): void {
  try {
    if (existsSync(workspaceDir)) rmSync(workspaceDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}

export async function runInIsolatedRuntime(opts: IsolatedExecOptions): Promise<IsolatedExecResult> {
  const started = performance.now();
  const provider = opts.provider ?? 'docker';
  const runner = opts.runner ?? defaultContainerRunner;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const spec = resolveRuntimeImage(opts.major);

  if (provider === 'docker') {
    const dockerArgs = buildHardenedDockerArgs({
      workspaceDir: opts.workspaceDir,
      image: spec.image,
      command: opts.command,
      cpus: opts.cpus,
      memoryMb: opts.memoryMb,
      pidsLimit: opts.pidsLimit,
      allowNetwork: opts.allowNetwork,
      readOnlySource: opts.readOnlySource,
    });
    const res = await runner.exec('docker', dockerArgs, {
      cwd: opts.workspaceDir,
      env: scriptEnv(process.execPath),
      timeoutMs,
      signal: opts.signal,
    });
    return {
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      cancelled: res.cancelled,
      environmentFailure: Boolean(res.spawnError),
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      stdout: sanitizeRuntimeLog(res.stdout),
      stderr: sanitizeRuntimeLog(res.spawnError ? `${res.spawnError}\n${res.stderr}` : res.stderr),
      dockerArgs,
    };
  }

  // Isolated host fallback (token-stripped scriptEnv, explicit nodeBin)
  const nodeBin = opts.nodeBin ?? process.execPath;
  const env = scriptEnv(nodeBin);
  const [cmd, ...rest] = opts.command;
  if (!cmd) throw new Error('Empty command');
  const res = await runner.exec(cmd === 'node' ? nodeBin : cmd, rest, {
    cwd: opts.workspaceDir,
    env,
    timeoutMs,
    signal: opts.signal,
  });
  return {
    exitCode: res.exitCode,
    timedOut: res.timedOut,
    cancelled: res.cancelled,
    environmentFailure: Boolean(res.spawnError),
    durationMs: Math.round((performance.now() - started) * 100) / 100,
    stdout: sanitizeRuntimeLog(res.stdout),
    stderr: sanitizeRuntimeLog(res.spawnError ? `${res.spawnError}\n${res.stderr}` : res.stderr),
  };
}
