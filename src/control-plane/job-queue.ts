/**
 * Zero-Dependency Durable Job Queue (Phase 6).
 *
 * Persists job state atomically to JSON on disk so orchestrator restarts
 * never lose jobs. Supports priorities, dedupeKey idempotency, dependency
 * gating, exponential backoff retries, dead-letter queue (DLQ), expiration,
 * cancellation, and queue backpressure.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { withExclusiveLock } from '../core/file-lock.js';
import { writeOutputAtomic } from '../core/safe-write.js';

export type QueueJobStatus =
  | 'queued'
  | 'leased'
  | 'completed'
  | 'failed'
  | 'dead-letter'
  | 'cancelled'
  | 'expired';

export interface QueuedMigrationJob {
  id: string;
  dedupeKey: string;
  campaignId: string;
  serviceId: string;
  repoPath: string;
  priority: number;
  dependsOn: string[];
  status: QueueJobStatus;
  attempts: number;
  maxAttempts: number;
  nextEligibleAt: number;
  expiresAt?: number;
  leasedBy?: string;
  leaseExpiresAt?: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface EnqueueJobInput {
  id: string;
  dedupeKey: string;
  campaignId: string;
  serviceId: string;
  repoPath: string;
  priority?: number;
  dependsOn?: string[];
  maxAttempts?: number;
  ttlMs?: number;
}

export interface JobQueueStore {
  load(): QueuedMigrationJob[];
  save(jobs: QueuedMigrationJob[]): void;
}

export class FileSystemJobQueueStore implements JobQueueStore {
  private readonly storePath: string;

  constructor(storePath: string) {
    this.storePath = storePath;
  }

  load(): QueuedMigrationJob[] {
    if (!existsSync(this.storePath)) return [];
    return JSON.parse(readFileSync(this.storePath, 'utf8')) as QueuedMigrationJob[];
  }

  save(jobs: QueuedMigrationJob[]): void {
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    const body = Buffer.from(JSON.stringify(jobs, null, 2) + '\n', 'utf8');
    withExclusiveLock(`${abs}.lock`, () => writeOutputAtomic(abs, body));
  }
}

export class InMemoryJobQueueStore implements JobQueueStore {
  private snapshot: QueuedMigrationJob[] = [];
  load(): QueuedMigrationJob[] {
    return this.snapshot.map((j) => ({ ...j, dependsOn: [...j.dependsOn] }));
  }
  save(jobs: QueuedMigrationJob[]): void {
    this.snapshot = jobs.map((j) => ({ ...j, dependsOn: [...j.dependsOn] }));
  }
}

export class DurableJobQueue {
  private jobs: Map<string, QueuedMigrationJob> = new Map();
  private readonly maxQueueDepth: number;
  private readonly store?: JobQueueStore;

  constructor(storeOrPath?: string | JobQueueStore, opts: { maxQueueDepth?: number } = {}) {
    this.maxQueueDepth = opts.maxQueueDepth ?? 5000;
    if (typeof storeOrPath === 'string') {
      this.store = new FileSystemJobQueueStore(storeOrPath);
    } else if (storeOrPath) {
      this.store = storeOrPath;
    }
    if (this.store) {
      this.loadFromStore();
    }
  }

  enqueue(input: EnqueueJobInput, now = Date.now()): { job: QueuedMigrationJob; deduplicated: boolean } {
    for (const existing of this.jobs.values()) {
      if (existing.dedupeKey === input.dedupeKey && existing.status !== 'cancelled' && existing.status !== 'expired') {
        return { job: existing, deduplicated: true };
      }
    }
    const activeCount = [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'leased').length;
    if (activeCount >= this.maxQueueDepth) {
      throw new Error(`Queue backpressure limit reached (maxQueueDepth=${this.maxQueueDepth}).`);
    }

    const job: QueuedMigrationJob = {
      id: input.id,
      dedupeKey: input.dedupeKey,
      campaignId: input.campaignId,
      serviceId: input.serviceId,
      repoPath: input.repoPath,
      priority: input.priority ?? 50,
      dependsOn: [...(input.dependsOn ?? [])],
      status: 'queued',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      nextEligibleAt: now,
      ...(input.ttlMs ? { expiresAt: now + input.ttlMs } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    this.persist();
    return { job, deduplicated: false };
  }

  leaseNext(workerId: string, leaseDurationMs = 30_000, now = Date.now()): QueuedMigrationJob | null {
    this.expireAndReclaim(now);
    const eligible = [...this.jobs.values()]
      .filter((j) => {
        if (j.status !== 'queued') return false;
        if (j.nextEligibleAt > now) return false;
        return j.dependsOn.every((depId) => this.jobs.get(depId)?.status === 'completed');
      })
      .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);

    const next = eligible[0];
    if (!next) return null;

    next.status = 'leased';
    next.leasedBy = workerId;
    next.leaseExpiresAt = now + leaseDurationMs;
    next.attempts += 1;
    next.updatedAt = now;
    this.persist();
    return next;
  }

  acknowledge(jobId: string, workerId: string, now = Date.now()): QueuedMigrationJob {
    const job = this.getOrThrow(jobId);
    if (job.status !== 'leased' || job.leasedBy !== workerId) {
      throw new Error(`Worker "${workerId}" does not hold active lease for job "${jobId}".`);
    }
    job.status = 'completed';
    job.leasedBy = undefined;
    job.leaseExpiresAt = undefined;
    job.updatedAt = now;
    this.persist();
    return job;
  }

  fail(jobId: string, workerId: string, error: string, baseBackoffMs = 500, now = Date.now()): QueuedMigrationJob {
    const job = this.getOrThrow(jobId);
    if (job.status !== 'leased' || job.leasedBy !== workerId) {
      throw new Error(`Worker "${workerId}" does not hold active lease for job "${jobId}".`);
    }
    job.leasedBy = undefined;
    job.leaseExpiresAt = undefined;
    job.lastError = error;
    job.updatedAt = now;

    if (job.attempts >= job.maxAttempts) {
      job.status = 'dead-letter';
    } else {
      job.status = 'queued';
      job.nextEligibleAt = now + baseBackoffMs * Math.pow(2, job.attempts - 1);
    }
    this.persist();
    return job;
  }

  cancel(jobId: string, now = Date.now()): QueuedMigrationJob {
    const job = this.getOrThrow(jobId);
    if (job.status === 'completed' || job.status === 'dead-letter') return job;
    job.status = 'cancelled';
    job.leasedBy = undefined;
    job.leaseExpiresAt = undefined;
    job.updatedAt = now;
    this.persist();
    return job;
  }

  /** Reclaim expired leases and mark TTL-expired jobs. */
  expireAndReclaim(now = Date.now()): { reclaimed: string[]; expired: string[] } {
    const reclaimed: string[] = [];
    const expired: string[] = [];
    let dirty = false;

    for (const job of this.jobs.values()) {
      if (job.expiresAt && job.expiresAt <= now && (job.status === 'queued' || job.status === 'leased')) {
        job.status = 'expired';
        job.leasedBy = undefined;
        job.leaseExpiresAt = undefined;
        job.updatedAt = now;
        expired.push(job.id);
        dirty = true;
      } else if (job.status === 'leased' && job.leaseExpiresAt !== undefined && job.leaseExpiresAt <= now) {
        job.leasedBy = undefined;
        job.leaseExpiresAt = undefined;
        job.updatedAt = now;
        job.status = job.attempts >= job.maxAttempts ? 'dead-letter' : 'queued';
        reclaimed.push(job.id);
        dirty = true;
      }
    }

    if (dirty) this.persist();
    return { reclaimed, expired };
  }

  /** Recover queue state after an orchestrator restart (re-queues interrupted leases). */
  recoverOnRestart(now = Date.now()): { requeued: string[]; deadLettered: string[] } {
    const requeued: string[] = [];
    const deadLettered: string[] = [];
    for (const job of this.jobs.values()) {
      if (job.status === 'leased') {
        job.leasedBy = undefined;
        job.leaseExpiresAt = undefined;
        job.updatedAt = now;
        if (job.attempts >= job.maxAttempts) {
          job.status = 'dead-letter';
          deadLettered.push(job.id);
        } else {
          job.status = 'queued';
          requeued.push(job.id);
        }
      }
    }
    this.persist();
    return { requeued, deadLettered };
  }

  getJob(jobId: string): QueuedMigrationJob | undefined {
    return this.jobs.get(jobId);
  }

  listJobs(): QueuedMigrationJob[] {
    return [...this.jobs.values()];
  }

  getMetrics() {
    const all = [...this.jobs.values()];
    return {
      total: all.length,
      queued: all.filter((j) => j.status === 'queued').length,
      leased: all.filter((j) => j.status === 'leased').length,
      completed: all.filter((j) => j.status === 'completed').length,
      deadLetter: all.filter((j) => j.status === 'dead-letter').length,
      cancelled: all.filter((j) => j.status === 'cancelled').length,
      expired: all.filter((j) => j.status === 'expired').length,
    };
  }

  private getOrThrow(jobId: string): QueuedMigrationJob {
    const j = this.jobs.get(jobId);
    if (!j) throw new Error(`Job "${jobId}" not found in DurableJobQueue.`);
    return j;
  }

  private persist(): void {
    if (!this.store) return;
    this.store.save([...this.jobs.values()]);
  }

  private loadFromStore(): void {
    if (!this.store) return;
    const raw = this.store.load();
    this.jobs = new Map(raw.map((j) => [j.id, j]));
  }
}
