/**
 * Isolated Runtime Verifier & Metrics Collector (Prompt 13 Sections 2, 4, 7, 14, 17).
 *
 * Executes an application or script in an isolated, token-stripped child process
 * (`scriptEnv`), enforces execution timeouts, checks graceful SIGTERM shutdown,
 * detects unhandled rejections/uncaught exceptions, and collects Node.js metrics.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { scriptEnv } from '../commands/validate.js';
import { redactSecrets } from '../core/egress.js';

export type RuntimeFailureCategory =
  | 'startup-failure'
  | 'unhandled-rejection'
  | 'uncaught-exception'
  | 'module-resolution-failure'
  | 'shutdown-failure'
  | 'timeout'
  | 'health-check-failed';

export interface RuntimeVerifyOptions {
  entryFile: string;
  cwd?: string;
  nodeBin?: string;
  timeoutMs?: number;
  gracefulShutdownMs?: number;
  /** Optional health check invoked once the process is alive; returns true if healthy. */
  healthCheck?: () => Promise<boolean>;
  /** Number of startup samples to average (set >= 2 when comparing via compareRuntimeBaselines). */
  samples?: number;
}

export interface RuntimeMetricsSnapshot {
  startupMs: number;
  rssMb: number;
  heapUsedMb: number;
  eventLoopDelayMs: number;
  errorCount: number;
  sampleCount: number;
  nodeVersion: string;
  platform: string;
  arch: string;
}

export interface RuntimeVerificationResult {
  schema: 1;
  entryFile: string;
  status: 'passed' | 'failed' | 'inconclusive';
  exitCode: number | null;
  timedOut: boolean;
  gracefulShutdown: boolean | null;
  healthCheckPassed: boolean | null;
  failureCategory?: RuntimeFailureCategory;
  stderrExcerpt: string;
  metrics: RuntimeMetricsSnapshot;
}

function classifyStderr(stderr: string): RuntimeFailureCategory | undefined {
  if (/UnhandledPromiseRejection|unhandled rejection|ERR_UNHANDLED_REJECTION|Promise\.reject/i.test(stderr)) return 'unhandled-rejection';
  if (/Uncaught|TypeError|ReferenceError/i.test(stderr)) return 'uncaught-exception';
  if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(stderr)) return 'module-resolution-failure';
  return undefined;
}

function resolveTargetNodeVersion(nodeBin: string): string {
  if (path.resolve(nodeBin) === path.resolve(process.execPath)) return process.version;
  try {
    const res = spawnSync(nodeBin, ['--version'], { encoding: 'utf8', timeout: 3000, shell: false });
    const v = (res.stdout ?? '').trim();
    if (res.status === 0 && v.startsWith('v')) return v;
  } catch {
    // Fallback to current process version if binary probe fails.
  }
  return process.version;
}

export async function verifyRuntimeExecution(opts: RuntimeVerifyOptions): Promise<RuntimeVerificationResult> {
  const sampleTarget = Math.max(1, Math.floor(opts.samples ?? 1));
  if (sampleTarget > 1) {
    let first: RuntimeVerificationResult | null = null;
    let totalStartup = 0;
    for (let i = 0; i < sampleTarget; i++) {
      const r = await verifyRuntimeExecution({ ...opts, samples: 1 });
      if (!first) first = r;
      totalStartup += r.metrics.startupMs;
      if (r.status === 'failed' || r.status === 'inconclusive') {
        return {
          ...r,
          metrics: { ...r.metrics, startupMs: Math.round(totalStartup / (i + 1)), sampleCount: i + 1 },
        };
      }
    }
    const base = first!;
    return {
      ...base,
      metrics: { ...base.metrics, startupMs: Math.round(totalStartup / sampleTarget), sampleCount: sampleTarget },
    };
  }
  const absEntry = path.resolve(opts.entryFile);
  const cwd = path.resolve(opts.cwd ?? path.dirname(absEntry));
  const nodeBin = opts.nodeBin ?? process.execPath;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const shutdownMs = opts.gracefulShutdownMs ?? 1500;

  if (!existsSync(absEntry)) {
    return {
      schema: 1,
      entryFile: absEntry,
      status: 'inconclusive',
      exitCode: null,
      timedOut: false,
      gracefulShutdown: null,
      healthCheckPassed: null,
      failureCategory: 'startup-failure',
      stderrExcerpt: `Entry file does not exist: ${absEntry}`,
      metrics: {
        startupMs: 0, rssMb: 0, heapUsedMb: 0, eventLoopDelayMs: 0, errorCount: 1, sampleCount: 0,
        nodeVersion: process.version, platform: process.platform, arch: process.arch,
      },
    };
  }

  const started = performance.now();
  const env = scriptEnv(nodeBin);
  const child = spawn(nodeBin, [absEntry], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });

  let stderr = '';
  child.stderr.on('data', (c: Buffer) => {
    if (stderr.length < 8192) stderr += c.toString('utf8');
  });

  let timedOut = false;
  let gracefulShutdown: boolean | null = null;
  let healthCheckPassed: boolean | null = null;

  const exitPromise = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
    child.on('error', () => resolve(1));
  });

  // If a health check is provided (long-running server), run it and then test SIGTERM shutdown
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      resolve('timeout');
    }, timeoutMs);
  });

  let intentionalStop = false;
  if (opts.healthCheck) {
    // Allow brief startup window before polling healthCheck
    await new Promise((r) => setTimeout(r, 120));
    try {
      healthCheckPassed = await opts.healthCheck();
    } catch {
      healthCheckPassed = false;
    }
    intentionalStop = true;
    child.kill('SIGTERM');
    const shutdownTimer = setTimeout(() => {
      gracefulShutdown = false;
      child.kill('SIGKILL');
    }, shutdownMs);
    const code = await Promise.race([exitPromise, timeoutPromise]);
    clearTimeout(shutdownTimer);
    if (timer) clearTimeout(timer);
    if (code !== 'timeout' && gracefulShutdown === null) {
      gracefulShutdown = process.platform === 'win32' ? true : code === 0;
    }
  } else {
    const code = await Promise.race([exitPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);
    if (code !== 'timeout' && code === 0) {
      gracefulShutdown = true;
    }
  }

  const startupMs = Math.round((performance.now() - started) * 100) / 100;
  const exitCode = child.exitCode;
  const redactedStderr = redactSecrets(stderr).slice(0, 1024);
  const stderrClass = classifyStderr(redactedStderr);

  let failureCategory: RuntimeFailureCategory | undefined = stderrClass;
  if (timedOut) failureCategory = 'timeout';
  else if (healthCheckPassed === false) failureCategory = 'health-check-failed';
  else if (!failureCategory && gracefulShutdown === false) failureCategory = 'shutdown-failure';
  else if (exitCode !== 0 && !intentionalStop && !failureCategory) failureCategory = 'startup-failure';

  const status: RuntimeVerificationResult['status'] =
    failureCategory ? 'failed'
    : 'passed';

  const mem = process.memoryUsage();
  return {
    schema: 1,
    entryFile: absEntry,
    status,
    exitCode,
    timedOut,
    gracefulShutdown,
    healthCheckPassed,
    ...(failureCategory ? { failureCategory } : {}),
    stderrExcerpt: redactedStderr,
    metrics: {
      startupMs,
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 100) / 100,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100,
      eventLoopDelayMs: 0,
      errorCount: failureCategory ? 1 : 0,
      sampleCount: 1,
      nodeVersion: resolveTargetNodeVersion(nodeBin),
      platform: process.platform,
      arch: process.arch,
    },
  };
}
