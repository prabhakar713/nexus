/**
 * Production Observability: Structured Logging & Metrics Collector (Task 10 Phase 9).
 *
 * Ensures every log entry carries correlation metadata and passes through
 * `redactSecrets` so tokens, passwords, and registry credentials never leak.
 */

import { redactSecrets } from '../core/egress.js';

export type LogSeverity = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  timestamp: string;
  severity: LogSeverity;
  component: string;
  correlationId: string;
  jobId?: string;
  repoId?: string;
  operation: string;
  runtimeVersion: string;
  errorCode?: string;
  durationMs?: number;
  message: string;
}

export class NexusLogger {
  private readonly entries: StructuredLogEntry[] = [];
  private readonly correlationId: string;
  private readonly component: string;
  private readonly sink?: (entry: StructuredLogEntry) => void;

  constructor(opts: { component: string; correlationId: string; sink?: (entry: StructuredLogEntry) => void }) {
    this.component = opts.component;
    this.correlationId = opts.correlationId;
    this.sink = opts.sink;
  }

  log(
    severity: LogSeverity,
    operation: string,
    message: string,
    meta: { jobId?: string; repoId?: string; errorCode?: string; durationMs?: number } = {},
  ): StructuredLogEntry {
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      severity,
      component: this.component,
      correlationId: this.correlationId,
      operation,
      runtimeVersion: process.version,
      message: redactSecrets(message),
      ...meta,
    };
    this.entries.push(entry);
    this.sink?.(entry);
    return entry;
  }

  getEntries(): readonly StructuredLogEntry[] {
    return this.entries;
  }
}

export interface NexusMetricsSnapshot {
  scanDurationMs: number;
  filesProcessed: number;
  findingsDetected: number;
  depsDurationMs: number;
  transformationsApplied: number;
  validationSuccessCount: number;
  validationFailureCount: number;
  validationSuccessRate: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRatio: number;
  jobFailures: number;
  peakRssMb: number;
}

export class NexusMetricsCollector {
  private scanDurationMs = 0;
  private filesProcessed = 0;
  private findingsDetected = 0;
  private depsDurationMs = 0;
  private transformationsApplied = 0;
  private validationSuccessCount = 0;
  private validationFailureCount = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private jobFailures = 0;
  private peakRssMb = 0;

  recordScan(durationMs: number, files: number, findings: number): void {
    this.scanDurationMs += durationMs;
    this.filesProcessed += files;
    this.findingsDetected += findings;
    this.sampleMemory();
  }

  recordDeps(durationMs: number): void {
    this.depsDurationMs += durationMs;
    this.sampleMemory();
  }

  recordTransformations(count: number): void {
    this.transformationsApplied += count;
  }

  recordValidation(passed: boolean): void {
    if (passed) this.validationSuccessCount++;
    else this.validationFailureCount++;
  }

  recordCache(hit: boolean): void {
    if (hit) this.cacheHits++;
    else this.cacheMisses++;
  }

  recordJobFailure(): void {
    this.jobFailures++;
  }

  private sampleMemory(): void {
    const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100;
    if (rssMb > this.peakRssMb) this.peakRssMb = rssMb;
  }

  snapshot(): NexusMetricsSnapshot {
    this.sampleMemory();
    const totalValidations = this.validationSuccessCount + this.validationFailureCount;
    const totalCache = this.cacheHits + this.cacheMisses;
    return {
      scanDurationMs: Math.round(this.scanDurationMs * 100) / 100,
      filesProcessed: this.filesProcessed,
      findingsDetected: this.findingsDetected,
      depsDurationMs: Math.round(this.depsDurationMs * 100) / 100,
      transformationsApplied: this.transformationsApplied,
      validationSuccessCount: this.validationSuccessCount,
      validationFailureCount: this.validationFailureCount,
      validationSuccessRate: totalValidations === 0 ? 0 : Math.round((this.validationSuccessCount / totalValidations) * 10000) / 100,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheHitRatio: totalCache === 0 ? 0 : Math.round((this.cacheHits / totalCache) * 10000) / 100,
      jobFailures: this.jobFailures,
      peakRssMb: this.peakRssMb,
    };
  }
}
