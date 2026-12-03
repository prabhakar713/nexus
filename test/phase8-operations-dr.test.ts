import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRuntimeConfig } from '../src/enterprise/runtime-config.js';
import { createNexusBackup, verifyNexusBackup, restoreNexusBackup } from '../src/enterprise/backup.js';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { DurableJobQueue } from '../src/control-plane/job-queue.js';
import { WorkerPool } from '../src/control-plane/worker-pool.js';

describe('Phase 8: Deployment, Operational Health, Config Validation & Disaster Recovery', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p8-ops-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('validates runtime configuration and blocks non-loopback production without NEXUS_AUTH_SECRET', () => {
    const dev = loadRuntimeConfig({});
    expect(dev.env).toBe('development');
    expect(dev.host).toBe('127.0.0.1');

    expect(() =>
      loadRuntimeConfig({ NEXUS_ENV: 'production', NEXUS_HOST: '0.0.0.0' }),
    ).toThrow(/NEXUS_AUTH_SECRET/);

    const prod = loadRuntimeConfig({
      NEXUS_ENV: 'production',
      NEXUS_HOST: '0.0.0.0',
      NEXUS_AUTH_SECRET: 'prod-hmac-secret-key-at-least-16-chars',
      NEXUS_MAX_CONCURRENCY: '8',
    });
    expect(prod.env).toBe('production');
    expect(prod.maxConcurrency).toBe(8);
  });

  it('exposes /health/live, /health/ready, /health/startup, and Prometheus /metrics without secrets', async () => {
    const q = new DurableJobQueue();
    q.enqueue({ id: 'j1', dedupeKey: 'k1', campaignId: 'c1', serviceId: 's1', repoPath: '/r1' });
    const pool = new WorkerPool();
    pool.registerWorker('w1', ['node24'], 2);

    const secret = 'super-secret-never-leak-in-health-123';
    const handle = await startNexusServer({ port: 0, authSecret: secret, jobQueue: q, workerPool: pool });
    try {
      const live = await fetch(`${handle.url}/health/live`);
      expect(live.status).toBe(200);
      const liveText = await live.text();
      expect(liveText).not.toContain(secret);

      const startup = await fetch(`${handle.url}/health/startup`);
      expect(startup.status).toBe(200);

      const ready = await fetch(`${handle.url}/health/ready`);
      expect(ready.status).toBe(200);
      expect(((await ready.json()) as { status: string }).status).toBe('ready');

      const denied = await fetch(`${handle.url}/metrics`);
      expect(denied.status).toBe(401);
      const token = issueAuthToken('ops@bank.local', 'auditor', secret, 120);
      const metrics = await fetch(`${handle.url}/metrics`, { headers: { Authorization: `Bearer ${token}` } });
      expect(metrics.status).toBe(200);
      const prom = await metrics.text();
      expect(prom).toContain('nexus_http_requests_total');
      expect(prom).toContain('nexus_queue_jobs_queued 1');
      expect(prom).toContain('nexus_workers_healthy 1');
    } finally {
      await handle.close();
    }
  });

  it('creates SHA-256 verified backup, rejects tampered backups, and restores into clean environment', () => {
    const stateDir = makeTmp();
    const backupDir = makeTmp();
    const restoreDir = makeTmp();

    mkdirSync(path.join(stateDir, 'audit'), { recursive: true });
    writeFileSync(path.join(stateDir, 'queue.json'), JSON.stringify([{ id: 'job-1', status: 'queued' }]));
    writeFileSync(path.join(stateDir, 'audit/chain.jsonl'), '{"migrationId":"mig-1"}\n');

    const manifest = createNexusBackup(stateDir, backupDir);
    expect(manifest.files).toHaveLength(2);
    expect(verifyNexusBackup(backupDir).valid).toBe(true);

    // Clean restore succeeds and matches byte-for-byte
    const restored = restoreNexusBackup(backupDir, restoreDir);
    expect(restored.restored).toEqual(['audit/chain.jsonl', 'queue.json']);
    expect(readFileSync(path.join(restoreDir, 'queue.json'), 'utf8')).toBe(
      readFileSync(path.join(stateDir, 'queue.json'), 'utf8'),
    );

    // Tamper with backup file -> verify fails and restore refuses
    writeFileSync(path.join(backupDir, 'data/queue.json'), '{"tampered":true}');
    const badCheck = verifyNexusBackup(backupDir);
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors[0]).toContain('SHA-256 mismatch');
    expect(() => restoreNexusBackup(backupDir, makeTmp())).toThrow(/Refusing restore/);
  });

  it('validates deployment manifests exist with non-root user and health probes', () => {
    const root = process.cwd();
    const df = readFileSync(path.join(root, 'deploy/Dockerfile'), 'utf8');
    const dc = readFileSync(path.join(root, 'deploy/docker-compose.yml'), 'utf8');
    const k8s = readFileSync(path.join(root, 'deploy/k8s/deployment.yaml'), 'utf8');

    expect(df).toContain('USER nexus');
    expect(df).toContain('--ignore-scripts');
    expect(df).toContain('/health/ready');
    expect(dc).toContain('read_only: true');
    expect(k8s).toContain('runAsNonRoot: true');
    expect(k8s).toContain('/health/live');
    expect(k8s).toContain('/health/ready');
    expect(existsSync(path.join(root, 'deploy/k8s/deployment.yaml'))).toBe(true);
  });
});
