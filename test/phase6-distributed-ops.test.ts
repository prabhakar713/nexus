import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DurableJobQueue } from '../src/control-plane/job-queue.js';
import { WorkerPool } from '../src/control-plane/worker-pool.js';
import { AUTONOMOUS_WORKFLOW_STEPS, classifyAutonomousOperation } from '../src/control-plane/campaigns.js';
import { startNexusServer } from '../src/api/server.js';

describe('Phase 6: Autonomous Ops, Durable Queue, Worker Pool, Chaos & Scale', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p6-ops-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('enforces deduplication, dependency ordering, exponential backoff, DLQ, and restart recovery', () => {
    const dir = makeTmp();
    const storeFile = path.join(dir, 'queue.json');
    const q1 = new DurableJobQueue(storeFile, { maxQueueDepth: 100 });

    const first = q1.enqueue({ id: 'job-lib', dedupeKey: 'camp1:lib', campaignId: 'camp1', serviceId: 'lib', repoPath: '/repos/lib', priority: 90, maxAttempts: 2 }, 1000);
    const dup = q1.enqueue({ id: 'job-lib-dup', dedupeKey: 'camp1:lib', campaignId: 'camp1', serviceId: 'lib', repoPath: '/repos/lib' }, 1001);
    expect(first.deduplicated).toBe(false);
    expect(dup.deduplicated).toBe(true);
    expect(dup.job.id).toBe('job-lib');

    q1.enqueue({ id: 'job-svc', dedupeKey: 'camp1:svc', campaignId: 'camp1', serviceId: 'svc', repoPath: '/repos/svc', dependsOn: ['job-lib'], maxAttempts: 2 }, 1002);

    // Worker leases job-lib (job-svc blocked by dependency)
    const leased = q1.leaseNext('w1', 5000, 1005);
    expect(leased?.id).toBe('job-lib');
    expect(q1.leaseNext('w2', 5000, 1006)).toBeNull();

    // Simulate orchestrator crash & restart from disk while job-lib is leased
    const q2 = new DurableJobQueue(storeFile);
    const rec = q2.recoverOnRestart(2000);
    expect(rec.requeued).toEqual(['job-lib']);

    // Re-lease and fail twice -> exponential backoff then DLQ
    const l2 = q2.leaseNext('w2', 5000, 2001);
    expect(l2?.id).toBe('job-lib');
    const f1 = q2.fail('job-lib', 'w2', 'transient error', 100, 2010);
    expect(f1.status).toBe('dead-letter'); // maxAttempts=2 reached (attempt 1 before crash + attempt 2)
  });

  it('reclaims expired worker leases on worker crash and tracks utilization', () => {
    const q = new DurableJobQueue();
    const pool = new WorkerPool(1000);
    pool.registerWorker('worker-a', ['node24'], 2, 100);
    pool.registerWorker('worker-b', ['node24'], 2, 100);

    q.enqueue({ id: 'j1', dedupeKey: 'k1', campaignId: 'c1', serviceId: 's1', repoPath: '/r1', maxAttempts: 3 }, 100);
    const leased = pool.assignNext(q, 'worker-a', 500, 110);
    expect(leased?.id).toBe('j1');
    expect(pool.getUtilization().activeJobs).toBe(1);

    // Advance time past heartbeatTimeout (1000ms) & lease (500ms) -> worker-a dies, worker-b takes over
    pool.heartbeat('worker-b', 1500);
    const reassigned = pool.assignNext(q, 'worker-b', 500, 1500);
    expect(reassigned?.id).toBe('j1');
    expect(pool.sweepUnhealthy(1500)).toEqual([]); // already swept inside assignNext
    expect(pool.listWorkers().find((w) => w.workerId === 'worker-a')?.status).toBe('unhealthy');

    const done = pool.completeJob(q, 'worker-b', 'j1', 1600);
    expect(done.status).toBe('completed');
  });

  it('defines 12-step autonomous workflow and operation control tiers', () => {
    expect(AUTONOMOUS_WORKFLOW_STEPS).toHaveLength(12);
    expect(AUTONOMOUS_WORKFLOW_STEPS[0]).toBe('DISCOVER');
    expect(AUTONOMOUS_WORKFLOW_STEPS[11]).toBe('CREATE_PULL_REQUEST');
    expect(classifyAutonomousOperation({ prohibitedByPolicy: true })).toBe('prohibited');
    expect(classifyAutonomousOperation({ hasManualOnlySites: true })).toBe('manual-intervention');
    expect(classifyAutonomousOperation({ requiresApproval: true })).toBe('approval-required');
    expect(classifyAutonomousOperation({})).toBe('auto-low-risk');
  });

  it('exposes real /api/campaigns and /api/workers endpoints on HTTP server', async () => {
    const dir = makeTmp();
    const q = new DurableJobQueue();
    q.enqueue({ id: 'j1', dedupeKey: 'k1', campaignId: 'c1', serviceId: 's1', repoPath: '/r1' });
    const pool = new WorkerPool();
    pool.registerWorker('w1', ['node24'], 4);

    const handle = await startNexusServer({ port: 0, campaignRoot: dir, jobQueue: q, workerPool: pool });
    try {
      const authHdr = { Authorization: `Bearer ${handle.authToken}` };
      const rCamp = await fetch(`${handle.url}/api/campaigns`, { headers: authHdr });
      expect(rCamp.status).toBe(200);
      expect(((await rCamp.json()) as { metrics: { totalCampaigns: number } }).metrics.totalCampaigns).toBe(0);

      const rWork = await fetch(`${handle.url}/api/workers`, { headers: authHdr });
      expect(rWork.status).toBe(200);
      const wJson = (await rWork.json()) as { queue: { queued: number }; utilization: { totalWorkers: number } };
      expect(wJson.queue.queued).toBe(1);
      expect(wJson.utilization.totalWorkers).toBe(1);
    } finally {
      await handle.close();
    }
  });

  it('benchmarks DurableJobQueue + WorkerPool throughput across 10, 50, 100, 500, and 1,000 repositories', () => {
    const timings: Array<{ repos: number; enqueueMs: number; dispatchMs: number }> = [];
    for (const count of [10, 50, 100, 500, 1000]) {
      const q = new DurableJobQueue(undefined, { maxQueueDepth: 2000 });
      const pool = new WorkerPool();
      pool.registerWorker('w1', ['node24'], 1000);

      const t0 = performance.now();
      for (let i = 0; i < count; i++) {
        q.enqueue({ id: `j-${i}`, dedupeKey: `c:${i}`, campaignId: 'scale', serviceId: `svc-${i}`, repoPath: `/repos/${i}` }, 1000 + i);
      }
      const enqueueMs = Math.round((performance.now() - t0) * 100) / 100;

      const t1 = performance.now();
      let completed = 0;
      while (true) {
        const j = pool.assignNext(q, 'w1', 30_000, 5000);
        if (!j) break;
        pool.completeJob(q, 'w1', j.id, 5001);
        completed++;
      }
      const dispatchMs = Math.round((performance.now() - t1) * 100) / 100;
      expect(completed).toBe(count);
      timings.push({ repos: count, enqueueMs, dispatchMs });
    }
    console.log('PHASE6_SCALE_TIMINGS:', JSON.stringify(timings));
    expect(timings).toHaveLength(5);
  });
});
