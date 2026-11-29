/**
 * Real Performance & Memory Benchmark Runner (Prompt 6 Section 13).
 *
 * Measures actual cold and warm wall-clock execution timings (performance.now)
 * and process memory usage (rssMb, heapUsedMb) — never invents benchmark numbers.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { scanProject } from '../scanner/index.js';
import { analyzeCompatibility } from '../compat/analyzer.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { selectRecipesForTransition } from '../recipes/all.js';
import { runRecipes } from '../core/runner.js';

export interface BenchmarkMetric {
  phase: string;
  coldMs: number;
  warmMs: number;
  rssMb: number;
  heapUsedMb: number;
}

export interface BenchmarkReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  nodeVersion: string;
  platform: string;
  arch: string;
  metrics: BenchmarkMetric[];
  totalColdMs: number;
  totalWarmMs: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function timeOp<T>(fn: () => Promise<T> | T): Promise<{ ms: number; rssMb: number; heapUsedMb: number }> {
  const t0 = performance.now();
  await fn();
  const ms = round2(performance.now() - t0);
  const mem = process.memoryUsage();
  return {
    ms,
    rssMb: round2(mem.rss / (1024 * 1024)),
    heapUsedMb: round2(mem.heapUsed / (1024 * 1024)),
  };
}

export async function runBenchmarkSuite(dir: string, fromMajor = 18, toMajor = 24): Promise<BenchmarkReport> {
  const absDir = path.resolve(dir);
  const recipes = selectRecipesForTransition(fromMajor, toMajor).map((r) => r.id);

  const phases: Array<{ name: string; fn: () => Promise<unknown> | unknown }> = [
    { name: 'scanProject', fn: () => scanProject(absDir) },
    { name: 'buildDependencyGraph', fn: () => buildDependencyGraph(absDir) },
    { name: 'analyzeCompatibility', fn: () => analyzeCompatibility(absDir, fromMajor, toMajor) },
    { name: 'runRecipes(dry-run)', fn: () => runRecipes(absDir, recipes, { write: false }) },
  ];

  const metrics: BenchmarkMetric[] = [];
  for (const p of phases) {
    const cold = await timeOp(p.fn);
    const warm = await timeOp(p.fn);
    metrics.push({
      phase: p.name,
      coldMs: cold.ms,
      warmMs: warm.ms,
      rssMb: warm.rssMb,
      heapUsedMb: warm.heapUsedMb,
    });
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    metrics,
    totalColdMs: round2(metrics.reduce((s, m) => s + m.coldMs, 0)),
    totalWarmMs: round2(metrics.reduce((s, m) => s + m.warmMs, 0)),
  };
}

export interface LargeRepoBenchmarkResult {
  schema: 1;
  fileCount: number;
  elapsedMs: number;
  filesPerSecond: number;
  totalEdits: number;
  errorsCount: number;
  rssMb: number;
}

/**
 * Measure AST transformation throughput and correctness on a synthetic large repository.
 */
export async function runLargeRepoBenchmark(fileCount = 200): Promise<LargeRepoBenchmarkResult> {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-large-bench-'));
  try {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'bench', version: '1.0.0' }), 'utf8');
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    for (let i = 0; i < fileCount; i++) {
      const content = i % 2 === 0
        ? `import { parse } from 'url';\nexport const u${i} = parse('https://example.com/${i}');\n`
        : `import fs from 'fs';\nexport const f${i} = typeof fs.readFileSync;\n`;
      writeFileSync(path.join(dir, 'src', `mod_${i}.ts`), content, 'utf8');
    }
    const t0 = performance.now();
    const rep = await runRecipes(dir, ['nexus.url-parse', 'nexus.node-protocol'], { write: false });
    const elapsedMs = round2(performance.now() - t0);
    const filesPerSecond = elapsedMs > 0 ? round2((fileCount / elapsedMs) * 1000) : fileCount;
    const rssMb = round2(process.memoryUsage().rss / (1024 * 1024));
    return {
      schema: 1,
      fileCount,
      elapsedMs,
      filesPerSecond,
      totalEdits: rep.totalEdits,
      errorsCount: rep.errors.length,
      rssMb,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
