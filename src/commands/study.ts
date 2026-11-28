import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { FileStatus } from '../core/files.js';

/**
 * `nexus study <evidenceRoot>` (T25): counts across the services in an evidence folder, as written by `migrate-all`
 * or `report --format jsonl`. It reads rule ids, severities, confidences and counts only. It never reads source code,
 * and its output has no file paths or line numbers.
 */
const RowSchema = z.object({
  id: z.string(), kbId: z.string().nullable(), ruleId: z.string().min(1),
  severity: z.enum(['must-fix', 'requires-testing', 'verify', 'recommended']),
  confidence: z.enum(['SAFE', 'REVIEW', 'UNPROVEN']),
  file: z.string(), line: z.number().int(), status: z.string(),
}).strict();
type Row = Omit<z.infer<typeof RowSchema>, 'confidence'> & { confidence: string };

const ReportSchema = z.object({
  register: z.array(z.object({ id: z.string(), kbId: z.string().nullable(), ruleId: z.string(), severity: RowSchema.shape.severity, confidence: RowSchema.shape.confidence.optional(), location: z.string(), status: z.string() }).passthrough()),
  detect: z.object({ verdict: z.enum(['CLEAN', 'FINDINGS', 'INCONCLUSIVE']).optional() }).passthrough().optional(),
}).passthrough();

export interface ServiceStudy {
  service: string;
  source: 'findings.jsonl' | 'report.json' | null;
  findings: number;
  /** The detect verdict when the service has a report.json; null when only findings.jsonl exists (it does not carry one). */
  verdict: 'CLEAN' | 'FINDINGS' | 'INCONCLUSIVE' | null;
}

export interface StudyReport {
  evidenceRoot: string;
  services: ServiceStudy[];
  totals: { services: number; findings: number };
  byRule: Record<string, number>;
  bySeverity: Record<string, number>;
  byConfidence: Record<string, number>;
  /** Per-service status: ok, skipped (no evidence file) or error (unreadable or not the fixed schema). */
  files: FileStatus[];
}

const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
const sorted = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)));

export function studyEvidence(root: string): StudyReport {
  const evidenceRoot = path.resolve(root);
  if (!existsSync(evidenceRoot) || !statSync(evidenceRoot).isDirectory()) throw new Error('evidence root is not a directory');
  const dirs = readdirSync(evidenceRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const services: ServiceStudy[] = [];
  const files: FileStatus[] = [];
  const byRule: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  const byConfidence: Record<string, number> = {};
  let findings = 0;

  for (const name of dirs) {
    const dir = path.join(evidenceRoot, name);
    let rows: Row[] | null = null;
    let source: ServiceStudy['source'] = null;
    let verdict: ServiceStudy['verdict'] = null;
    try {
      const jsonl = path.join(dir, 'findings.jsonl');
      const rep = path.join(dir, 'report.json');
      if (existsSync(rep)) {
        const parsed = ReportSchema.safeParse(JSON.parse(readFileSync(rep, 'utf8')));
        if (!parsed.success) throw new Error('report.json does not have the report schema');
        verdict = parsed.data.detect?.verdict ?? null;
        if (!existsSync(jsonl)) {
          source = 'report.json';
          rows = parsed.data.register.map((r) => ({ id: r.id, kbId: r.kbId, ruleId: r.ruleId, severity: r.severity, confidence: r.confidence ?? 'unlabelled', file: '', line: 0, status: r.status }));
        }
      }
      if (existsSync(jsonl)) {
        source = 'findings.jsonl';
        rows = readFileSync(jsonl, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '').map((l, i) => {
          const r = RowSchema.safeParse(JSON.parse(l));
          if (!r.success) throw new Error(`findings.jsonl line ${i + 1} does not have the fixed schema`);
          return r.data;
        });
      }
    } catch (e) {
      services.push({ service: name, source: null, findings: 0, verdict: null });
      files.push({ file: name, status: 'error', reason: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (rows === null) {
      services.push({ service: name, source: null, findings: 0, verdict: null });
      files.push({ file: name, status: 'skipped', reason: 'no findings.jsonl or report.json' });
      continue;
    }
    for (const r of rows) { bump(byRule, r.ruleId); bump(bySeverity, r.severity); bump(byConfidence, r.confidence); }
    findings += rows.length;
    services.push({ service: name, source, findings: rows.length, verdict });
    files.push({ file: name, status: 'ok' });
  }
  return { evidenceRoot, services, totals: { services: services.filter((s) => s.source !== null).length, findings }, byRule: sorted(byRule), bySeverity: sorted(bySeverity), byConfidence: sorted(byConfidence), files };
}
