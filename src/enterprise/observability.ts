/**
 * Enterprise Migration Observability & Structured Auditability (Phase 7).
 *
 * Captures migrationId, projectId, serviceId, versions, recipe execution,
 * file/dependency changes, validation results, failures, recovery operations,
 * and duration in both redacted JSON and human-readable formats.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';

export interface MigrationAuditRecord {
  schema: 1;
  migrationId: string;
  correlationId?: string;
  actor?: string;
  prevSha256?: string;
  entrySha256?: string;
  projectId: string;
  serviceId: string;
  sourceVersion: number;
  targetVersion: number;
  timestamp: string;
  durationMs: number;
  recipesExecuted: string[];
  fileChanges: Array<{ file: string; edits: number }>;
  dependencyChanges: Array<{ name: string; action: string; target: string | null }>;
  validationResults: { overallPassed: boolean; stages: Array<{ stage: string; status: string }> } | null;
  failures: string[];
  recoveryOperations: string[];
  status: 'previewed' | 'succeeded' | 'failed' | 'rolled-back' | 'awaiting-authorization';
}

export class MigrationAuditLogger {
  private readonly records: MigrationAuditRecord[] = [];
  private lastHash = '0'.repeat(64);

  constructor(private readonly logFilePath?: string) {}

  record(entry: MigrationAuditRecord): MigrationAuditRecord {
    const prevSha256 = this.lastHash;
    const base: MigrationAuditRecord = {
      ...entry,
      correlationId: entry.correlationId ?? `corr-${entry.migrationId}`,
      prevSha256,
      failures: entry.failures.map((f) => redactSecrets(f)),
      recoveryOperations: entry.recoveryOperations.map((r) => redactSecrets(r)),
    };
    const entrySha256 = createHash('sha256').update(JSON.stringify(base)).digest('hex');
    const sanitized: MigrationAuditRecord = { ...base, entrySha256 };
    this.lastHash = entrySha256;
    this.records.push(sanitized);
    if (this.logFilePath) {
      const abs = path.resolve(this.logFilePath);
      mkdirSync(path.dirname(abs), { recursive: true });
      appendFileSync(abs, JSON.stringify(sanitized) + '\n', 'utf8');
    }
    return sanitized;
  }

  verifyHashChain(): { valid: boolean; count: number; brokenIndex?: number } {
    let expectedPrev = '0'.repeat(64);
    for (let i = 0; i < this.records.length; i++) {
      const r = this.records[i]!;
      if (r.prevSha256 !== expectedPrev) return { valid: false, count: this.records.length, brokenIndex: i };
      const { entrySha256, ...rest } = r;
      const computed = createHash('sha256').update(JSON.stringify(rest)).digest('hex');
      if (computed !== entrySha256) return { valid: false, count: this.records.length, brokenIndex: i };
      expectedPrev = entrySha256;
    }
    return { valid: true, count: this.records.length };
  }

  getRecords(): MigrationAuditRecord[] {
    return [...this.records];
  }

  toJsonLines(): string {
    return this.records.map((r) => JSON.stringify(r)).join('\n');
  }

  formatHumanLog(): string {
    return this.records
      .map((r) => {
        const lines = [
          `[${r.timestamp}] migration=${r.migrationId} project=${r.projectId} service=${r.serviceId} Node ${r.sourceVersion}->${r.targetVersion} status=${r.status} duration=${r.durationMs}ms`,
          `  recipes=${r.recipesExecuted.length} filesChanged=${r.fileChanges.length} depsChanged=${r.dependencyChanges.length}`,
        ];
        if (r.validationResults) {
          lines.push(`  validation=${r.validationResults.overallPassed ? 'PASSED' : 'FAILED'}`);
        }
        if (r.failures.length > 0) lines.push(`  failures: ${r.failures.join(' | ')}`);
        if (r.recoveryOperations.length > 0) lines.push(`  recovery: ${r.recoveryOperations.join(' | ')}`);
        return lines.join('\n');
      })
      .join('\n');
  }
}
