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

export function parallelAstRunner(workers?: number): AstBatchRunner {
  return async (items, includeFingerprints) => {
    const sibling = fileURLToPath(new URL('./ast-worker.js', import.meta.url));
    const built = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'core', 'ast-worker.js');
    const workerJs = existsSync(sibling) ? sibling : existsSync(built) ? built : null;
    if (!workerJs || items.length < 2) {
      return null;
    }

    const workerCount = Math.min(Math.max(1, workers ?? Math.max(2, os.cpus().length - 1)), items.length);
    const shards: Array<Array<{ rel: string; text: string }>> = Array.from({ length: workerCount }, () => []);
    items.forEach((m, idx) => shards[idx % workerCount]!.push({ rel: m.rel, text: m.text }));

    const shardResults = await Promise.all(
      shards.map(
        (shard) =>
          new Promise<AstWorkerItemResult[]>((resolve, reject) => {
            const w = new Worker(workerJs);
            w.once('message', (msg: { results: AstWorkerItemResult[] }) => {
              void w.terminate();
              resolve(msg.results);
            });
            w.once('error', (err) => {
              void w.terminate();
              reject(err);
            });
            w.postMessage({ items: shard, includeFingerprints });
          }),
      ),
    );

    return shardResults.flat();
  };
}
