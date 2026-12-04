/**
 * Cached & Parallel Production Wrapper for `detectInDir` (F-13).
 *
 * Kept outside `src/detect/` so `src/detect/*` preserves its pure, read-only
 * T24 sandbox invariant while CLI, API server, and org scans use incremental
 * content-hash caching (in `os.tmpdir()`) and worker_threads parallelism.
 */

import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { detectInDir, type DetectReport } from '../detect/index.js';
import { listSourceFiles } from './files.js';
import { FileSystemDetectCache } from './scan-cache.js';
import { parallelAstRunner } from './ast-pool.js';

export async function detectInDirCached(
  dir: string,
  opts: { sourceMajor?: number | null; targetMajor?: number; includeFingerprints?: boolean; useCache?: boolean; workers?: number } = {},
): Promise<DetectReport> {
  const root = path.resolve(dir);
  const cache =
    opts.useCache === false
      ? undefined
      : new FileSystemDetectCache(
          path.join(os.tmpdir(), 'nexus-detect-cache', `${createHash('sha256').update(root).digest('hex').slice(0, 16)}.json`),
        );

  const files = await listSourceFiles(root);
  const wantWorkers = opts.workers !== undefined ? opts.workers > 1 && files.length >= 2 : files.length >= 40;
  const batchRunner = wantWorkers ? parallelAstRunner({ workers: opts.workers }) : undefined;

  const report = await detectInDir(root, {
    cache,
    batchRunner,
    includeFingerprints: opts.includeFingerprints,
    sourceMajor: opts.sourceMajor,
    targetMajor: opts.targetMajor,
  });

  if (cache) {
    try {
      cache.flush();
    } catch {
      // Best-effort cache flush
    }
  }
  return report;
}
