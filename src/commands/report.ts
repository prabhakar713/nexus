import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { redactSecrets } from '../core/egress.js';
import { resolveOut } from '../core/safe-out.js';
import { renderJunit, renderSarif } from '../core/sarif.js';
import { renderCompareHtml, renderFullHtml } from '../core/html-report.js';
import { mdc } from '../core/service-report.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { scanProject, type ScanReport } from '../scanner/index.js';
import { detectInDir, fingerprintSourceFindings, type DetectReport } from '../detect/index.js';
import { newAnalysisProject } from '../core/project.js';
import { readSourceFile } from '../core/files.js';
import { loadKnowledgeBase, planMigration, type KbEntry, type MigrationPlan } from '../kb/index.js';
import { isInsideReal } from '../core/inside.js';
import { assertDetectReadSomething } from '../core/project-dir.js';
import type { Severity } from '../detect/rules.js';
import type { Confidence } from '../core/confidence.js';
import { applyInlineSuppressions, type SuppressedFinding } from '../core/suppression.js';
import {
  detectExternalFixes,
  saveScanBaseline,
  syncFixHistoryWithWorkspace,
  type FixHistoryEntry,
} from '../core/fix-history.js';

export interface RegisterItem {
  id: string;
  kbId: string | null;
  ruleId: string;
  severity: Severity;
  /** SAFE, REVIEW or UNPROVEN: how sure the analysis is that this site is what the rule describes. */
  confidence: Confidence;
  location: string;
  fingerprint?: string;
  status: 'open';
  owner: null;
  evidence: string;
}

export interface ReportTelemetry {
  scanMs: number;
  detectMs: number;
  planMs: number;
  totalMs: number;
}

export interface MigrationReport {
  projectDir: string;
  from: number;
  to: number;
  scan: ScanReport;
  plan: MigrationPlan;
  detect: DetectReport;
  register: RegisterItem[];
  suppressed?: SuppressedFinding[];
  fixesApplied?: FixHistoryEntry[];
  telemetry?: ReportTelemetry;
  stagesNotRun: Array<{ stage: string; status: 'not run' }>;
}

const NOT_RUN = ['build', 'tests', 'security scan', 'performance'];

function kbForRule(ruleId: string, entries: KbEntry[]): string | null {
  return entries.find((e) => e.detectRuleIds.includes(ruleId))?.id ?? null;
}

export async function buildReport(projectDir: string, from: number, to: number): Promise<MigrationReport> {
  const totalStart = Date.now();
  const root = path.resolve(projectDir);
  const kb = loadKnowledgeBase();

  const tScan = Date.now();
  const scan = await scanProject(root);
  const scanMs = Date.now() - tScan;

  const tDetect = Date.now();
  const detect = await detectInDir(root, { includeFingerprints: true });
  const detectMs = Date.now() - tDetect;

  const tPlan = Date.now();
  const plan = planMigration(from, to, kb);
  const planMs = Date.now() - tPlan;

  const { active, suppressed } = applyInlineSuppressions(root, detect.findings);
  const sorted = [...active].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  const register: RegisterItem[] = sorted.map((f, i) => {
    const location = `${f.file}:${f.line}`;
    const fp = detect.fingerprints?.[`${f.ruleId}::${location}`];
    return {
      id: `MIG-${String(i + 1).padStart(3, '0')}`,
      kbId: kbForRule(f.ruleId, kb.entries),
      ruleId: f.ruleId,
      severity: f.severity,
      confidence: f.confidence,
      location,
      ...(fp ? { fingerprint: fp } : {}),
      status: 'open',
      owner: null,
      evidence: location,
    };
  });
  const discoveredFixes = detectExternalFixes(root, detect.findings);
  const fixesApplied = syncFixHistoryWithWorkspace(root, detect.findings, discoveredFixes);
  if (existsSync(path.join(root, '.nexus-review'))) {
    saveScanBaseline(root, detect.findings);
  }
  return {
    projectDir: root,
    from,
    to,
    scan,
    plan,
    detect,
    register,
    suppressed,
    ...(fixesApplied.length > 0 ? { fixesApplied } : {}),
    telemetry: { scanMs, detectMs, planMs, totalMs: Date.now() - totalStart },
    stagesNotRun: NOT_RUN.map((stage) => ({ stage, status: 'not run' as const })),
  };
}

function markdown(report: MigrationReport): string {
  const must = report.register.filter((r) => r.severity === 'must-fix');
  const rest = report.register.filter((r) => r.severity !== 'must-fix');
  const row = (r: RegisterItem) => `| ${mdc(r.id)} | ${mdc(r.location)} | ${mdc(r.ruleId)} | ${mdc(r.severity)} | ${mdc(r.confidence)} |`;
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
    ...(d.unproven.length ? d.unproven.map((u) => `| ${mdc(u.file)}:${u.line} | ${mdc(u.reason)} |`) : ['| | none |']),
    '',
    ...(d.skipped.length || d.errors.length ? ['## Files not analysed', '', '| file | status | reason |', '| --- | --- | --- |', ...d.skipped.map((f) => `| ${mdc(f.file)} | skipped | ${mdc(f.reason)} |`), ...d.errors.map((f) => `| ${mdc(f.file)} | error | ${mdc(f.message)} |`), ''] : []),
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

export type ReportFormat = 'json' | 'jsonl' | 'csv' | 'sarif' | 'junit' | 'full-html' | 'all';

export async function writeReport(projectDir: string, from: number, to: number, outDir: string, format: ReportFormat = 'json'): Promise<MigrationReport> {
  const root = path.resolve(projectDir);
  const out = path.resolve(outDir);
  if (isInsideReal(root, out)) throw new Error('Refusing to write evidence inside the project. Choose a directory outside the source tree.');
  const report = await buildReport(root, from, to);
  assertDetectReadSomething(report.detect);
  mkdirSync(out, { recursive: true });
  const write = (name: string, text: string): void => { writeFileSync(path.join(out, name), redactSecrets(text), 'utf8'); };
  if (format === 'jsonl') write('findings.jsonl', renderJsonl(findingRows(report)));
  else if (format === 'csv') write('findings.csv', renderCsv(findingRows(report)));
  else if (format === 'sarif') write('findings.sarif', renderSarif(report.detect));
  else if (format === 'junit') write('findings.junit.xml', renderJunit(report.detect));
  else if (format === 'full-html') write('full-report.html', renderFullHtml(report));
  else if (format === 'all') {
    write('report.json', JSON.stringify(report, null, 2) + '\n');
    write('report.md', markdown(report));
    write('findings.jsonl', renderJsonl(findingRows(report)));
    write('findings.csv', renderCsv(findingRows(report)));
    write('findings.sarif', renderSarif(report.detect));
    write('findings.junit.xml', renderJunit(report.detect));
    write('full-report.html', renderFullHtml(report));
  } else {
    write('report.json', JSON.stringify(report, null, 2) + '\n');
    write('report.md', markdown(report));
  }
  return report;
}

export function writeCompareReport(beforeJsonPath: string, afterJsonPath: string, outDir: string): string {
  const before = JSON.parse(readFileSync(path.resolve(beforeJsonPath), 'utf8')) as MigrationReport;
  const after = JSON.parse(readFileSync(path.resolve(afterJsonPath), 'utf8')) as MigrationReport;
  const out = resolveOut(outDir, { kind: 'dir', projectDirs: [before.projectDir, after.projectDir] });
  mkdirSync(out, { recursive: true });
  const dest = path.join(out, 'compare-report.html');
  writeFileSync(dest, redactSecrets(renderCompareHtml(before, after)), 'utf8');
  return dest;
}
