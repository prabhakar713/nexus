import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  scanRepositoryBounded,
  validateArchiveEntryPath,
  validateProductionConfig,
  validateSafeRepoPath,
} from '../src/security/repo-guard.js';
import { NexusLogger, NexusMetricsCollector } from '../src/observability/telemetry.js';
import { BoundedExecutionPool, classifyFailure, runWithRetry } from '../src/resilience/execution-guard.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Production Security, Observability, Resilience & Config (Task 10)', () => {
  it('blocks path traversal, Zip-Slip archive entries, symlinks, oversized files, and honors AbortSignal', async () => {
    const dir = makeTmp('nx-prod-sec-');
    mkdirSync(path.join(dir, 'src/a/b/c'), { recursive: true });
    writeFileSync(path.join(dir, 'src/ok.js'), 'export const ok = 1;\n');
    writeFileSync(path.join(dir, 'src/a/b/c/deep.js'), 'export const deep = 2;\n');
    writeFileSync(path.join(dir, 'src/huge.js'), 'x'.repeat(5000));
    writeFileSync(path.join(dir, '.env'), 'SECRET=123\n');
    try { symlinkSync('/etc/passwd', path.join(dir, 'src/evil.js')); } catch { /* Windows perms */ }

    expect(validateSafeRepoPath(dir, '../outside.js').ok).toBe(false);
    expect(validateSafeRepoPath(dir, 'src/ok.js\0.png').ok).toBe(false);
    expect(validateArchiveEntryPath(dir, '../../etc/passwd').ok).toBe(false);
    expect(validateArchiveEntryPath(dir, '/etc/passwd').ok).toBe(false);
    expect(validateArchiveEntryPath(dir, 'src/clean.js').ok).toBe(true);

    const bounded = await scanRepositoryBounded(dir, {
      maxDepth: 2,
      maxFiles: 5,
      maxFileBytes: 2048,
    });
    expect(bounded.files).toEqual(['src/ok.js']);
    expect(bounded.skippedOversized).toContain('src/huge.js');
    expect(bounded.files).not.toContain('.env');
    expect(bounded.files).not.toContain('src/evil.js');

    const ctrl = new AbortController();
    ctrl.abort();
    await expect(scanRepositoryBounded(dir, { signal: ctrl.signal })).rejects.toThrow(/cancelled/i);
  });

  it('validates production platform configuration with safe defaults and rejects invalid limits', () => {
    const def = validateProductionConfig({});
    expect(def.ok).toBe(true);
    if (def.ok) {
      expect(def.config.runtimeValidation.allowNetwork).toBe(false);
      expect(def.config.logging.redactSecrets).toBe(true);
    }

    const bad = validateProductionConfig({
      supportedMajors: [10],
      runtimeValidation: { timeoutMs: 10, memoryMb: 8 },
    });
    expect(bad.ok).toBe(false);
  });

  it('emits correlation-tagged structured logs with secret redaction and tracks metrics', () => {
    const logger = new NexusLogger({ component: 'scanner', correlationId: 'corr-123' });
    const entry = logger.log('error', 'registry-fetch', 'failed with token=ghp_superSecretTokenValue12345', {
      jobId: 'job-1',
      repoId: 'repo-1',
      errorCode: 'ETIMEDOUT',
      durationMs: 42,
    });
    expect(entry.correlationId).toBe('corr-123');
    expect(entry.message).not.toContain('ghp_superSecretTokenValue12345');

    const metrics = new NexusMetricsCollector();
    metrics.recordScan(120, 50, 4);
    metrics.recordDeps(80);
    metrics.recordTransformations(2);
    metrics.recordValidation(true);
    metrics.recordValidation(false);
    metrics.recordCache(true);
    metrics.recordCache(false);
    const snap = metrics.snapshot();
    expect(snap.filesProcessed).toBe(50);
    expect(snap.validationSuccessRate).toBe(50);
    expect(snap.cacheHitRatio).toBe(50);
    expect(snap.peakRssMb).toBeGreaterThan(0);
  });

  it('retries transient errors with backoff, refuses non-idempotent retries, and bounds pool concurrency', async () => {
    expect(classifyFailure(new Error('ETIMEDOUT'))).toBe('transient-infrastructure');
    expect(classifyFailure(new Error('SyntaxError'))).toBe('application-failure');

    let transientCalls = 0;
    const ok = await runWithRetry(async () => {
      transientCalls++;
      if (transientCalls < 2) throw new Error('ETIMEDOUT');
      return 'recovered';
    }, { baseDelayMs: 5, maxAttempts: 3, jitter: false });
    expect(ok).toBe('recovered');
    expect(transientCalls).toBe(2);

    let nonIdemCalls = 0;
    await expect(
      runWithRetry(async () => {
        nonIdemCalls++;
        throw new Error('ETIMEDOUT');
      }, { idempotent: false, baseDelayMs: 5 }),
    ).rejects.toThrow(/ETIMEDOUT/);
    expect(nonIdemCalls).toBe(1);

    let active = 0;
    let maxObserved = 0;
    const pool = new BoundedExecutionPool(2);
    const results = await pool.runAll(
      [1, 2, 3, 4, 5].map((n) => async () => {
        active++;
        if (active > maxObserved) maxObserved = active;
        await new Promise((r) => setTimeout(r, 10));
        active--;
        return n * 2;
      }),
    );
    expect(results).toEqual([2, 4, 6, 8, 10]);
    expect(maxObserved).toBeLessThanOrEqual(2);
  });
});
