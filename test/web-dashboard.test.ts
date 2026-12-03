import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startNexusServer } from '../src/api/server.js';
import { DurableJobQueue } from '../src/control-plane/job-queue.js';
import { WorkerPool } from '../src/control-plane/worker-pool.js';
import { issueAuthToken } from '../src/control-plane/governance.js';

describe('NEXUS Control-Plane Web Dashboard & Metrics Summary', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-web-dash-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('serves multi-tab CSP-locked Web Dashboard HTML with required contract markers', async () => {
    const handle = await startNexusServer({ port: 0 });
    try {
      const res = await fetch(`${handle.url}/`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      const html = await res.text();
      expect(html).toContain('NEXUS Control Plane Dashboard');
      expect(html).toContain("default-src 'self'");
      expect(html).toContain('x-nexus-org');
      expect(html).toContain('/api/portfolio/summary');
      expect(html).toContain('/api/coverage');
      expect(html).toContain('/api/metrics/summary');
      expect(html).toContain('data-tab="overview"');
      expect(html).toContain('data-tab="analysis"');
      expect(html).toContain('data-tab="copilot"');
      expect(html).toContain('data-tab="portfolio"');
      expect(html).toContain('data-tab="ops"');
      expect(html).toContain('data-tab="raw"');
    } finally {
      await handle.close();
    }
  });

  it('exposes stateDir-persisted queue and workers on /api/workers and /api/metrics/summary with Bearer auth', async () => {
    const stateDir = makeTmp();
    const q = new DurableJobQueue(path.join(stateDir, 'job-queue.json'));
    q.enqueue({ id: 'dash-j1', dedupeKey: 'dk-1', campaignId: 'c1', serviceId: 'svc-1', repoPath: '/tmp/svc-1' }, 100);
    const pool = new WorkerPool(30_000, path.join(stateDir, 'workers.json'));
    pool.registerWorker('dash-w1', ['node24'], 4, 100);

    const secret = 'web-dashboard-auth-secret-12345';
    const handle = await startNexusServer({ port: 0, authSecret: secret, stateDir });
    try {
      const unauth = await fetch(`${handle.url}/api/metrics/summary`);
      expect(unauth.status).toBe(401);

      const token = issueAuthToken('ops@bank.local', 'auditor', secret, 120);
      const workersRes = await fetch(`${handle.url}/api/workers`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(workersRes.status).toBe(200);
      const workersJson = (await workersRes.json()) as {
        queue: { queued: number };
        utilization: { totalWorkers: number; healthyWorkers: number };
        workers: Array<{ workerId: string }>;
      };
      expect(workersJson.queue.queued).toBe(1);
      expect(workersJson.utilization.totalWorkers).toBe(1);
      expect(workersJson.workers[0]?.workerId).toBe('dash-w1');

      const summaryRes = await fetch(`${handle.url}/api/metrics/summary`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(summaryRes.status).toBe(200);
      const summaryJson = (await summaryRes.json()) as {
        totalRequests: number;
        rssBytes: number;
        queue: { queued: number };
        workers: { healthyWorkers: number };
        campaignsCount: number;
      };
      expect(summaryJson.totalRequests).toBeGreaterThanOrEqual(2);
      expect(summaryJson.rssBytes).toBeGreaterThan(0);
      expect(summaryJson.queue.queued).toBe(1);
      expect(summaryJson.workers.healthyWorkers).toBe(1);

      const openapiRes = await fetch(`${handle.url}/openapi.json`, { headers: { Authorization: `Bearer ${token}` } });
      const openapiJson = (await openapiRes.json()) as { paths: Record<string, unknown> };
      expect(openapiJson.paths['/api/metrics/summary']).toBeDefined();
    } finally {
      await handle.close();
    }
  });
});
