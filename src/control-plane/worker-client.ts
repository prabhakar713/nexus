/**
 * Remote Distributed Worker Client (Phase 19 / P2).
 *
 * Connects to `nexus serve` over HTTP:
 *   POST /api/workers/register -> POST /api/workers/lease ->
 *   run detect / migration (dry-run by default) ->
 *   POST /api/workers/complete | /api/workers/fail.
 */

import { detectInDir } from '../detect/index.js';
import { createMigrationEngine } from '../api/index.js';

export interface RemoteWorkerOptions {
  serverUrl: string;
  workerId: string;
  token?: string;
  capabilities?: string[];
  maxConcurrency?: number;
  write?: boolean;
  fromMajor?: number;
  toMajor?: number;
}

export interface RemoteWorkerRunResult {
  registered: boolean;
  leasedJobId: string | null;
  status: 'idle' | 'completed' | 'failed';
  error?: string;
}

export async function runRemoteWorkerOnce(opts: RemoteWorkerOptions): Promise<RemoteWorkerRunResult> {
  const base = opts.serverUrl.replace(/\/$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

  const regRes = await fetch(`${base}/api/workers/register`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      workerId: opts.workerId,
      capabilities: opts.capabilities ?? ['node24', 'ast'],
      maxConcurrency: opts.maxConcurrency ?? 2,
    }),
  });
  if (!regRes.ok) {
    throw new Error(`Worker registration failed: HTTP ${regRes.status}`);
  }

  const leaseRes = await fetch(`${base}/api/workers/lease`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ workerId: opts.workerId }),
  });
  if (!leaseRes.ok) {
    throw new Error(`Worker lease failed: HTTP ${leaseRes.status}`);
  }
  const { job } = (await leaseRes.json()) as { job: { id: string; repoPath: string } | null };
  if (!job) {
    return { registered: true, leasedJobId: null, status: 'idle' };
  }

  try {
    await fetch(`${base}/api/workers/heartbeat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workerId: opts.workerId }),
    });
    if (opts.write) {
      const engine = createMigrationEngine({
        projectPath: job.repoPath,
        sourceNodeVersion: opts.fromMajor ?? 18,
        targetNodeVersion: opts.toMajor ?? 24,
      });
      await engine.migrate({ dryRun: false, typeAware: true });
    } else {
      await detectInDir(job.repoPath);
    }

    const compRes = await fetch(`${base}/api/workers/complete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workerId: opts.workerId, jobId: job.id }),
    });
    if (!compRes.ok) throw new Error(`Worker complete failed: HTTP ${compRes.status}`);
    return { registered: true, leasedJobId: job.id, status: 'completed' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await fetch(`${base}/api/workers/fail`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workerId: opts.workerId, jobId: job.id, error: msg }),
    }).catch(() => {});
    return { registered: true, leasedJobId: job.id, status: 'failed', error: msg };
  }
}

export interface RemoteWorkerLoopOptions extends RemoteWorkerOptions {
  pollIntervalMs?: number;
  maxIterations?: number;
  signal?: AbortSignal;
}

export async function runRemoteWorkerLoop(opts: RemoteWorkerLoopOptions): Promise<RemoteWorkerRunResult[]> {
  const pollMs = Math.max(10, opts.pollIntervalMs ?? 2000);
  const maxIter = opts.maxIterations ?? Infinity;
  const results: RemoteWorkerRunResult[] = [];

  for (let i = 0; i < maxIter; i++) {
    if (opts.signal?.aborted) break;
    const res = await runRemoteWorkerOnce(opts);
    results.push(res);
    if (opts.signal?.aborted || i + 1 >= maxIter) break;
    if (res.status === 'idle') {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, pollMs);
        opts.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }
  }
  return results;
}
