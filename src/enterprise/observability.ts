/**
 * Enterprise Migration Observability & Structured Auditability (Phase 7).
 *
 * Captures migrationId, projectId, serviceId, versions, recipe execution,
 * file/dependency changes, validation results, failures, recovery operations,
 * and duration in both redacted JSON and human-readable formats.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';

export interface MigrationAuditRecord {
  schema: 1;
  migrationId: string;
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
  status: 'succeeded' | 'failed' | 'rolled-back' | 'awaiting-authorization';
}

export class MigrationAuditLogger {
  private readonly records: MigrationAuditRecord[] = [];

  constructor(private readonly logFilePath?: string) {}

  record(entry: MigrationAuditRecord): MigrationAuditRecord {
    const sanitized: MigrationAuditRecord = {
      ...entry,
      failures: entry.failures.map((f) => redactSecrets(f)),
      recoveryOperations: entry.recoveryOperations.map((r) => redactSecrets(r)),
    };
    this.records.push(sanitized);
    if (this.logFilePath) {
      const abs = path.resolve(this.logFilePath);
      mkdirSync(path.dirname(abs), { recursive: true });
      appendFileSync(abs, JSON.stringify(sanitized) + '\n', 'utf8');
    }
    return sanitized;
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
