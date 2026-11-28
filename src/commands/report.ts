import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { scanProject, type ScanReport } from '../scanner/index.js';
import { detectInDir, type DetectReport } from '../detect/index.js';
import { loadKnowledgeBase, planMigration, type KbEntry, type MigrationPlan } from '../kb/index.js';
import { isInside } from '../core/inside.js';
import type { Severity } from '../detect/rules.js';
import type { Confidence } from '../core/confidence.js';

export interface RegisterItem {
  id: string;
  kbId: string | null;
  ruleId: string;
  severity: Severity;
  /** SAFE, REVIEW or UNPROVEN: how sure the analysis is that this site is what the rule describes. */
  confidence: Confidence;
  location: string;
  status: 'open';
  owner: null;
  evidence: string;
}

export interface MigrationReport {
  projectDir: string;
  from: number;
  to: number;
  scan: ScanReport;
  plan: MigrationPlan;
  detect: DetectReport;
  register: RegisterItem[];
  stagesNotRun: Array<{ stage: string; status: 'not run' }>;
}

const NOT_RUN = ['build', 'tests', 'security scan', 'performance'];

function kbForRule(ruleId: string, entries: KbEntry[]): string | null {
  return entries.find((e) => e.detectRuleIds.includes(ruleId))?.id ?? null;
}

export async function buildReport(projectDir: string, from: number, to: number): Promise<MigrationReport> {
  const root = path.resolve(projectDir);
  const kb = loadKnowledgeBase();
  const scan = await scanProject(root);
  const detect = await detectInDir(root);
  const plan = planMigration(from, to, kb);
  const sorted = [...detect.findings].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  const register: RegisterItem[] = sorted.map((f, i) => {
    const location = `${f.file}:${f.line}`;
    return {
      id: `MIG-${String(i + 1).padStart(3, '0')}`,
      kbId: kbForRule(f.ruleId, kb.entries),
      ruleId: f.ruleId,
      severity: f.severity,
      confidence: f.confidence,
      location,
      status: 'open',
      owner: null,
      evidence: location,
    };
  });
  return {
    projectDir: root, from, to, scan, plan, detect, register,
    stagesNotRun: NOT_RUN.map((stage) => ({ stage, status: 'not run' as const })),
  };
}

function markdown(report: MigrationReport): string {
  const must = report.register.filter((r) => r.severity === 'must-fix');
  const rest = report.register.filter((r) => r.severity !== 'must-fix');
  const row = (r: RegisterItem) => `| ${r.id} | ${r.location} | ${r.ruleId} | ${r.severity} | ${r.confidence} |`;
  const d = report.detect;
  const lines = [
    '# NEXUS migration report',
    '',
    `From Node ${report.from} to Node ${report.to}. Supported upgrade: ${report.plan.upgrade.supported ? 'yes' : 'no'}.`,
    '',
    `Detect verdict: ${d.verdict}. Resolved sites: ${d.coverage.resolved} of ${d.coverage.total}. Files analysed: ${d.coverage.files.analysed} of ${d.coverage.files.total}.`,
    ...(d.verdict === 'INCONCLUSIVE' ? ['', 'INCONCLUSIVE means NEXUS could not rule out a problem: some sites could not be resolved or some files were skipped or failed. It is not a clean result.'] : []),
    '',
    '## Must fix',
    '',
    '| id | location | rule | severity | confidence |',
    '| --- | --- | --- | --- | --- |',
    ...(must.length ? must.map(row) : ['| | | | | none |']),
    '',
    '## Other findings',
    '',
    '| id | location | rule | severity | confidence |',
    '| --- | --- | --- | --- | --- |',
    ...(rest.length ? rest.map(row) : ['| | | | | none |']),
    '',
    '## Could not be resolved (UNPROVEN)',
    '',
    '| location | reason |',
    '| --- | --- |',
    ...(d.unproven.length ? d.unproven.map((u) => `| ${u.file}:${u.line} | ${u.reason} |`) : ['| | none |']),
    '',
    ...(d.skipped.length || d.errors.length ? ['## Files not analysed', '', '| file | status | reason |', '| --- | --- | --- |', ...d.skipped.map((f) => `| ${f.file} | skipped | ${f.reason} |`), ...d.errors.map((f) => `| ${f.file} | error | ${f.message.replace(/\|/g, '/')} |`), ''] : []),
    '## Stages not run',
    '',
    ...report.stagesNotRun.map((s) => `- ${s.stage}: ${s.status}`),
    '',
  ];
  return lines.join('\n');
}

/** The fixed column order of findings.jsonl and findings.csv (T25). Never changes without a new schema version. */
export const FINDINGS_COLUMNS = ['id', 'kbId', 'ruleId', 'severity', 'confidence', 'file', 'line', 'status'] as const;
export type FindingsRow = { id: string; kbId: string | null; ruleId: string; severity: Severity; confidence: Confidence; file: string; line: number; status: string };

export function findingRows(report: MigrationReport): FindingsRow[] {
  return report.register.map((r) => {
    const cut = r.location.lastIndexOf(':');
    return { id: r.id, kbId: r.kbId, ruleId: r.ruleId, severity: r.severity, confidence: r.confidence, file: r.location.slice(0, cut), line: Number(r.location.slice(cut + 1)), status: r.status };
  });
}

export function renderJsonl(rows: FindingsRow[]): string {
  return rows.map((r) => JSON.stringify({ id: r.id, kbId: r.kbId, ruleId: r.ruleId, severity: r.severity, confidence: r.confidence, file: r.file, line: r.line, status: r.status })).join('\n') + (rows.length ? '\n' : '');
}

/** RFC 4180 quoting, and a leading apostrophe on a cell a spreadsheet would run as a formula (a path may start with = + - or @). */
function csvCell(v: string | number | null): string {
  let t = v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

export function renderCsv(rows: FindingsRow[]): string {
  const lines = [FINDINGS_COLUMNS.join(',')];
  for (const r of rows) lines.push([r.id, r.kbId, r.ruleId, r.severity, r.confidence, r.file, r.line, r.status].map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}

export type ReportFormat = 'json' | 'jsonl' | 'csv';

export async function writeReport(projectDir: string, from: number, to: number, outDir: string, format: ReportFormat = 'json'): Promise<MigrationReport> {
  const root = path.resolve(projectDir);
  const out = path.resolve(outDir);
  if (isInside(root, out)) throw new Error('Refusing to write evidence inside the project. Choose a directory outside the source tree.');
  const report = await buildReport(root, from, to);
  mkdirSync(out, { recursive: true });
  if (format === 'jsonl') writeFileSync(path.join(out, 'findings.jsonl'), renderJsonl(findingRows(report)), 'utf8');
  else if (format === 'csv') writeFileSync(path.join(out, 'findings.csv'), renderCsv(findingRows(report)), 'utf8');
  else {
    writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    writeFileSync(path.join(out, 'report.md'), markdown(report), 'utf8');
  }
  return report;
}
