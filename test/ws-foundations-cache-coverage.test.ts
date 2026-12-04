import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectInDirCached } from '../src/core/detect-cached.js';
import { analyzeEcosystemDependencies } from '../src/deps/ecosystem-intel.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('WS0.3 Bench, WS1.1 Cache/Workers & WS2.1/2.2 Offline Signals Coverage', () => {
  it('produces byte-identical findings between cold no-cache and warm cached detectInDirCached runs', async () => {
    const dir = makeTmp('nx-ws1-cache-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cache-svc', engines: { node: '16' } }));
    writeFileSync(path.join(dir, 'a.js'), 'const assert = require("node:assert"); process.assert(true);\n');
    writeFileSync(path.join(dir, 'b.js'), 'const u = require("util"); u.isArray([]);\n');

    const noCache = await detectInDirCached(dir, { useCache: false, workers: 1 });
    const coldCache = await detectInDirCached(dir, { useCache: true, workers: 1 });
    const warmCache = await detectInDirCached(dir, { useCache: true, workers: 1 });

    expect(coldCache.findings).toEqual(noCache.findings);
    expect(warmCache.findings).toEqual(noCache.findings);
  });

  it('classifies every locked package with offlineSignals and lists notEvaluatedDirectDeps', async () => {
    const dir = makeTmp('nx-ws2-cov-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'cov-svc',
      dependencies: { 'mystery-pkg': '^1.0.0', 'express': '^4.18.2' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'cov-svc',
      lockfileVersion: 3,
      packages: {
        '': { name: 'cov-svc', dependencies: { 'mystery-pkg': '^1.0.0', 'express': '^4.18.2' } },
        'node_modules/mystery-pkg': { version: '1.0.0' },
        'node_modules/express': { version: '4.18.2', engines: { node: '>= 0.10.0' } },
      },
    }));

    const rep = await analyzeEcosystemDependencies(dir, { fromMajor: 18, targetMajor: 24 });
    expect(rep.coverage).toBeDefined();
    expect(rep.coverage?.totalLocked).toBe(rep.packages.length);
    expect(rep.coverage?.notEvaluatedDirectDeps).toContain('mystery-pkg');
    const mystery = rep.packages.find((p) => p.name === 'mystery-pkg');
    expect(mystery?.offlineSignals?.signalClass).toBe('not-evaluated');
  });

  it('runs scripts/bench.mjs and writes structured timing & RSS JSON', () => {
    const outDir = makeTmp('nx-ws0-bench-');
    const outFile = path.join(outDir, 'bench.json');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'bench.mjs'), '--out', outFile], {
      cwd: ROOT,
      stdio: 'ignore',
    });
    expect(existsSync(outFile)).toBe(true);
    const parsed = JSON.parse(readFileSync(outFile, 'utf8')) as {
      schema: number;
      results: Array<{ label: string; durationMs: number; peakRssMb: number }>;
    };
    expect(parsed.schema).toBe(1);
    expect(parsed.results.some((r) => r.label === 'cli-version')).toBe(true);
  }, 30_000);
});
