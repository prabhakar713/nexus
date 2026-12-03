/**
 * Distributed Worker Pool & Lease Manager (Phase 6).
 *
 * Manages worker registration, health heartbeats, capability matching,
 * concurrency caps, lease reclamation on crash, and utilization metrics.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { withExclusiveLock } from '../core/file-lock.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import type { DurableJobQueue, QueuedMigrationJob } from './job-queue.js';

export interface WorkerRegistration {
  workerId: string;
  capabilities: string[];
  maxConcurrency: number;
  activeJobIds: string[];
  status: 'healthy' | 'unhealthy' | 'draining';
  lastHeartbeatAt: number;
}

export class WorkerPool {
  private readonly workers = new Map<string, WorkerRegistration>();
  private readonly heartbeatTimeoutMs: number;
  private readonly storePath?: string;

  constructor(heartbeatTimeoutMs = 30_000, storePath?: string) {
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const raw = JSON.parse(readFileSync(this.storePath, 'utf8')) as WorkerRegistration[];
      for (const w of raw) this.workers.set(w.workerId, w);
    }
  }

  private persist(): void {
    if (!this.storePath) return;
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    const body = Buffer.from(JSON.stringify([...this.workers.values()], null, 2) + '\n', 'utf8');
    withExclusiveLock(`${abs}.lock`, () => writeOutputAtomic(abs, body));
  }

  registerWorker(workerId: string, capabilities: string[] = ['node24', 'ast'], maxConcurrency = 2, now = Date.now()): WorkerRegistration {
    const reg: WorkerRegistration = {
      workerId,
      capabilities: [...capabilities],
      maxConcurrency,
      activeJobIds: [],
      status: 'healthy',
      lastHeartbeatAt: now,
    };
    this.workers.set(workerId, reg);
    this.persist();
    return reg;
  }

  heartbeat(workerId: string, now = Date.now()): WorkerRegistration {
    const w = this.getOrThrow(workerId);
    w.lastHeartbeatAt = now;
    if (w.status === 'unhealthy') w.status = 'healthy';
    this.persist();
    return w;
  }

  drainWorker(workerId: string): WorkerRegistration {
    const w = this.getOrThrow(workerId);
    w.status = 'draining';
    this.persist();
    return w;
  }

  /** Detect dead workers whose heartbeat expired and mark them unhealthy. */
  sweepUnhealthy(now = Date.now()): string[] {
    const dead: string[] = [];
    for (const w of this.workers.values()) {
      if (w.status === 'healthy' && now - w.lastHeartbeatAt > this.heartbeatTimeoutMs) {
        w.status = 'unhealthy';
        w.activeJobIds = [];
        dead.push(w.workerId);
      }
    }
    if (dead.length > 0) this.persist();
    return dead;
  }

  assignNext(queue: DurableJobQueue, workerId: string, leaseMs = 30_000, now = Date.now()): QueuedMigrationJob | null {
    this.sweepUnhealthy(now);
    const w = this.getOrThrow(workerId);
    if (w.status !== 'healthy') return null;
    if (w.activeJobIds.length >= w.maxConcurrency) return null;

    const job = queue.leaseNext(workerId, leaseMs, now);
    if (!job) return null;
    w.activeJobIds.push(job.id);
    this.persist();
    return job;
  }

  completeJob(queue: DurableJobQueue, workerId: string, jobId: string, now = Date.now()): QueuedMigrationJob {
    const w = this.getOrThrow(workerId);
    w.activeJobIds = w.activeJobIds.filter((id) => id !== jobId);
    this.persist();
    return queue.acknowledge(jobId, workerId, now);
  }

  failJob(queue: DurableJobQueue, workerId: string, jobId: string, error: string, now = Date.now()): QueuedMigrationJob {
    const w = this.getOrThrow(workerId);
    w.activeJobIds = w.activeJobIds.filter((id) => id !== jobId);
    this.persist();
    return queue.fail(jobId, workerId, error, 500, now);
  }

  listWorkers(): WorkerRegistration[] {
    return [...this.workers.values()];
  }

  getUtilization() {
    const list = this.listWorkers();
    const totalCapacity = list.reduce((s, w) => s + (w.status === 'healthy' ? w.maxConcurrency : 0), 0);
    const activeJobs = list.reduce((s, w) => s + w.activeJobIds.length, 0);
    return {
      totalWorkers: list.length,
      healthyWorkers: list.filter((w) => w.status === 'healthy').length,
      unhealthyWorkers: list.filter((w) => w.status === 'unhealthy').length,
      totalCapacity,
      activeJobs,
      utilizationRatio: totalCapacity > 0 ? Number((activeJobs / totalCapacity).toFixed(3)) : 0,
    };
  }

  private getOrThrow(workerId: string): WorkerRegistration {
    const w = this.workers.get(workerId);
    if (!w) throw new Error(`Worker "${workerId}" is not registered.`);
    return w;
  }
}
