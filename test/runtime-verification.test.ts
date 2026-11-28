import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyRuntimeExecution, type RuntimeMetricsSnapshot } from '../src/runtime/verifier.js';
import { compareRuntimeBaselines } from '../src/runtime/regression.js';
import { runAsyncAndTlsChecks } from '../src/runtime/async-security.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 13 Runtime Observability & Post-Migration Verification', () => {
  it('verifyRuntimeExecution detects clean startup, unhandled rejections, timeouts, and graceful shutdown', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-rt-'));
    const okFile = path.join(dir, 'ok.mjs');
    const rejFile = path.join(dir, 'rej.mjs');
    const hangFile = path.join(dir, 'hang.mjs');
    const srvFile = path.join(dir, 'srv.mjs');

    writeFileSync(okFile, 'console.log("ready");\n');
    writeFileSync(rejFile, 'Promise.reject(new Error("boom-unhandled"));\n');
    writeFileSync(hangFile, 'setInterval(() => {}, 1000);\n');
    writeFileSync(srvFile, 'const t = setInterval(() => {}, 1000);\nprocess.on("SIGTERM", () => { clearInterval(t); process.exit(0); });\n');

    try {
      const okRes = await verifyRuntimeExecution({ entryFile: okFile });
      expect(okRes.status).toBe('passed');
      expect(okRes.metrics.errorCount).toBe(0);

      const rejRes = await verifyRuntimeExecution({ entryFile: rejFile });
      expect(rejRes.status).toBe('failed');
      expect(rejRes.failureCategory).toBe('unhandled-rejection');

      const hangRes = await verifyRuntimeExecution({ entryFile: hangFile, timeoutMs: 250 });
      expect(hangRes.status).toBe('failed');
      expect(hangRes.timedOut).toBe(true);
      expect(hangRes.failureCategory).toBe('timeout');

      const srvRes = await verifyRuntimeExecution({ entryFile: srvFile, healthCheck: async () => true });
      expect(srvRes.status).toBe('passed');
      expect(srvRes.healthCheckPassed).toBe(true);
      expect(srvRes.gracefulShutdown).toBe(true);

      const missingRes = await verifyRuntimeExecution({ entryFile: path.join(dir, 'does-not-exist.mjs') });
      expect(missingRes.status).toBe('inconclusive');

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'runtime-verify', okFile, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).status).toBe('passed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it('compareRuntimeBaselines detects real regressions vs noise and marks insufficient samples inconclusive', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-rt-cmp-'));
    const base: RuntimeMetricsSnapshot = {
      startupMs: 100, rssMb: 100, heapUsedMb: 50, eventLoopDelayMs: 2, errorCount: 0, sampleCount: 5,
      nodeVersion: 'v18.20.0', platform: 'darwin', arch: 'arm64',
    };

    try {
      // Small 5% bump -> noise/ok, passed
      const minor: RuntimeMetricsSnapshot = { ...base, nodeVersion: 'v24.22.3', startupMs: 105, rssMb: 105 };
      expect(compareRuntimeBaselines(base, minor).overallStatus).toBe('passed');

      // Large 80% memory + event-loop jump -> regression
      const bad: RuntimeMetricsSnapshot = { ...base, nodeVersion: 'v24.22.3', rssMb: 180, eventLoopDelayMs: 50 };
      const regRep = compareRuntimeBaselines(base, bad);
      expect(regRep.overallStatus).toBe('regression');
      expect(regRep.deltas.find((d) => d.metric === 'rssMb')?.verdict).toBe('regression');
      expect(regRep.deltas.find((d) => d.metric === 'eventLoopDelayMs')?.verdict).toBe('regression');

      // Insufficient sampleCount -> inconclusive
      const inc: RuntimeMetricsSnapshot = { ...base, sampleCount: 1 };
      expect(compareRuntimeBaselines(base, inc).overallStatus).toBe('inconclusive');

      // CLI runtime-compare
      const bFile = path.join(dir, 'base.json');
      const tFile = path.join(dir, 'target.json');
      writeFileSync(bFile, JSON.stringify(base));
      writeFileSync(tFile, JSON.stringify(minor));
      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'runtime-compare', '--baseline', bFile, '--target', tFile, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).overallStatus).toBe('passed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runAsyncAndTlsChecks verifies AbortController, stream backpressure, event-loop delay, and TLS defaults', async () => {
    const rep = await runAsyncAndTlsChecks();
    expect(rep.passed).toBe(true);
    expect(rep.abortControllerOk).toBe(true);
    expect(rep.streamBackpressureOk).toBe(true);
    expect(['TLSv1.2', 'TLSv1.3']).toContain(rep.tlsMinVersion);
  });
});
