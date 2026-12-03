/**
 * Parallel worker_threads AST batch runner (Phase 5).
 * Injected into detectInDir(dir, { batchRunner: parallelAstRunner() }).
 */
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { AstBatchRunner } from '../detect/index.js';
import type { AstWorkerItemResult } from './ast-worker.js';

export interface ParallelAstOptions {
  workers?: number;
  timeoutMs?: number;
  maxOldGenerationSizeMb?: number;
}

export function parallelAstRunner(workersOrOpts?: number | ParallelAstOptions): AstBatchRunner {
  const opts: ParallelAstOptions =
    typeof workersOrOpts === 'number' ? { workers: workersOrOpts } : (workersOrOpts ?? {});
  const timeoutMs = opts.timeoutMs ?? 60_000;

  return async (items, includeFingerprints) => {
    const sibling = fileURLToPath(new URL('./ast-worker.js', import.meta.url));
    const built = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'core', 'ast-worker.js');
    const workerJs = existsSync(sibling) ? sibling : existsSync(built) ? built : null;
    if (!workerJs || items.length < 2) {
      return null;
    }

    const workerCount = Math.min(Math.max(1, opts.workers ?? Math.max(2, os.cpus().length - 1)), items.length);
    const shards: Array<Array<{ rel: string; text: string }>> = Array.from({ length: workerCount }, () => []);
    items.forEach((m, idx) => shards[idx % workerCount]!.push({ rel: m.rel, text: m.text }));

    const shardResults = await Promise.all(
      shards.map(
        (shard) =>
          new Promise<AstWorkerItemResult[]>((resolve) => {
            let settled = false;
            const resourceLimits = opts.maxOldGenerationSizeMb
              ? { maxOldGenerationSizeMb: opts.maxOldGenerationSizeMb }
              : undefined;
            const w = new Worker(workerJs, resourceLimits ? { resourceLimits } : undefined);

            const finish = (res: AstWorkerItemResult[]) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              void w.terminate();
              resolve(res);
            };

            const failShard = (reason: string) => {
              finish(shard.map((item) => ({ rel: item.rel, error: reason })));
            };

            const timer = setTimeout(() => {
              failShard(`AST worker timed out after ${timeoutMs}ms`);
            }, timeoutMs);

            w.once('message', (msg: { results: AstWorkerItemResult[] }) => {
              finish(msg.results);
            });
            w.once('error', (err) => {
              failShard(`AST worker error: ${err instanceof Error ? err.message : String(err)}`);
            });
            w.once('exit', (code) => {
              if (!settled && code !== 0) {
                failShard(`AST worker exited with code ${code}`);
              }
            });
            w.postMessage({ items: shard, includeFingerprints });
          }),
      ),
    );

    return shardResults.flat();
  };
}
