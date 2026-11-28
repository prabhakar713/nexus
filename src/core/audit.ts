import { appendFileSync, constants, accessSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';

export interface AuditSummary {
  filesScanned?: number;
  findingsBySeverity?: Record<string, number>;
  edits?: number;
}

export interface AuditRecord {
  ts: string;
  user: string;
  command: string;
  args: string[];
  cwd: string;
  nodeVersion: string;
  exitCode: number;
  durationMs: number;
  summary: AuditSummary;
}

const SENSITIVE = /token|password|secret|key/i;

/** Replace values of flags whose name contains token, password, secret or key. */
export function redactArgs(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = a.match(/^--([^=]+)(?:=([\s\S]*))?$/);
    if (m && SENSITIVE.test(m[1])) {
      if (m[2] !== undefined) out.push(`--${m[1]}=[redacted]`);
      else {
        out.push(a);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) { out.push('[redacted]'); i++; }
      }
    } else out.push(a);
  }
  return out;
}

export function assertAuditWritable(file: string): void {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  try {
    accessSync(dir, constants.W_OK);
  } catch {
    throw new Error(`audit log is not writable: ${file}`);
  }
}

export function buildAuditRecord(input: {
  command: string;
  args: string[];
  exitCode: number;
  durationMs: number;
  summary: AuditSummary;
  cwd?: string;
}): AuditRecord {
  return {
    ts: new Date().toISOString(),
    user: userInfo().username,
    command: input.command,
    args: redactArgs(input.args),
    cwd: input.cwd ?? process.cwd(),
    nodeVersion: process.version,
    exitCode: input.exitCode,
    durationMs: input.durationMs,
    summary: {
      ...(input.summary.filesScanned !== undefined ? { filesScanned: input.summary.filesScanned } : {}),
      ...(input.summary.findingsBySeverity ? { findingsBySeverity: input.summary.findingsBySeverity } : {}),
      ...(input.summary.edits !== undefined ? { edits: input.summary.edits } : {}),
    },
  };
}

export function appendAudit(file: string, record: AuditRecord): void {
  appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
}
