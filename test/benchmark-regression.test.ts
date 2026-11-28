import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runBenchmarkSuite } from '../src/enterprise/benchmark.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 6 Performance Benchmarks & Regression Corpus', () => {
  it('runBenchmarkSuite records real cold/warm timings and memory metrics via CLI and API', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-bench-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'bench-svc', version: '1.0.0', engines: { node: '>=18' } }));
    writeFileSync(path.join(dir, 'src', 'index.js'), "const util = require('util');\nmodule.exports = (x) => util.isArray(x);\n");

    try {
      const rep = await runBenchmarkSuite(dir, 18, 24);
      expect(rep.schema).toBe(1);
      expect(rep.metrics).toHaveLength(4);
      for (const m of rep.metrics) {
        expect(m.coldMs).toBeGreaterThanOrEqual(0);
        expect(m.warmMs).toBeGreaterThanOrEqual(0);
        expect(m.rssMb).toBeGreaterThan(0);
        expect(m.heapUsedMb).toBeGreaterThan(0);
      }

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'benchmark', dir, '--from', '18', '--to', '24', '--json'], { encoding: 'utf8' });
      const parsed = JSON.parse(cliOut);
      expect(parsed.totalColdMs).toBeGreaterThanOrEqual(0);
      expect(parsed.metrics).toHaveLength(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
