import path from 'node:path';
import type { DetectReport, Finding } from '../detect/index.js';
import type { RunReport, SiteReport } from './runner.js';

type FileGroup = 'Application Code' | 'Tests' | 'Config & Infra';

const CONFIG_BASENAMES = new Set([
  'package.json',
  'package-lock.json',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'jenkinsfile',
  '.nvmrc',
  '.node-version',
  '.tool-versions',
  'ecosystem.config.js',
  'ecosystem.config.cjs',
]);

function classifyFile(file: string): FileGroup {
  const norm = file.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (
    CONFIG_BASENAMES.has(base) ||
    norm.startsWith('.github/') ||
    norm.startsWith('deploy/') ||
    base.endsWith('.yml') ||
    base.endsWith('.yaml') ||
    base.endsWith('.json')
  ) {
    return 'Config & Infra';
  }
  if (
    norm.startsWith('test/') ||
    norm.startsWith('tests/') ||
    norm.includes('/__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(norm)
  ) {
    return 'Tests';
  }
  return 'Application Code';
}

function groupByFile<T extends { file: string }>(items: readonly T[]): Map<FileGroup, Map<string, T[]>> {
  const groups = new Map<FileGroup, Map<string, T[]>>([
    ['Application Code', new Map()],
    ['Config & Infra', new Map()],
    ['Tests', new Map()],
  ]);
  for (const item of items) {
    const group = classifyFile(item.file);
    const byFile = groups.get(group)!;
    const list = byFile.get(item.file);
    if (list) list.push(item);
    else byFile.set(item.file, [item]);
  }
  return groups;
}

function shortMessage(msg: string, max = 110): string {
  const oneLine = msg.replace(/\s+/g, ' ').trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 3)}...`;
}

/**
 * Developer-friendly, file-by-file summary of a `DetectReport` (no source snippets).
 */
export function renderDetectPretty(report: DetectReport): string {
  const lines: string[] = [];
  const pct = (report.coverage.ratio * 100).toFixed(1);
  lines.push(`NEXUS Detect — ${path.basename(report.dir) || report.dir}`);
  lines.push(`Verdict: ${report.verdict} | Files: ${report.filesScanned} source, ${report.configFilesScanned} config | Coverage: ${pct}% (${report.coverage.resolved}/${report.coverage.total})`);
  lines.push(
    `Severity: must-fix=${report.countsBySeverity['must-fix']}, requires-testing=${report.countsBySeverity['requires-testing']}, verify=${report.countsBySeverity.verify}, recommended=${report.countsBySeverity.recommended}`,
  );
  lines.push(
    `Confidence: SAFE=${report.coverage.byConfidence.SAFE}, REVIEW=${report.coverage.byConfidence.REVIEW}, UNPROVEN=${report.coverage.byConfidence.UNPROVEN}`,
  );
  lines.push('');

  const grouped = groupByFile(report.findings);
  for (const [groupName, byFile] of grouped) {
    if (byFile.size === 0) continue;
    lines.push(`=== ${groupName} (${byFile.size} files) ===`);
    const files = [...byFile.keys()].sort();
    for (const file of files) {
      const items = [...byFile.get(file)!].sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
      const mustFix = items.filter((f) => f.severity === 'must-fix').length;
      const badge = mustFix > 0 ? `${items.length} findings (${mustFix} must-fix)` : `${items.length} findings`;
      lines.push(`  ${file} — ${badge}`);
      for (const f of items) {
        const judged = f.validation ? `, ${f.validation}` : '';
        lines.push(`    L${String(f.line).padEnd(4)} [${f.severity}] ${f.ruleId} (${f.confidence}${judged}): ${shortMessage(f.message)}`);
      }
    }
    lines.push('');
  }

  if (report.unproven.length > 0) {
    lines.push(`=== Unproven Sites (${report.unproven.length}) ===`);
    for (const u of report.unproven) {
      lines.push(`  ${u.file}:${u.line} — ${u.reason}`);
    }
    lines.push('');
  }

  if (report.skipped.length > 0) {
    lines.push(`=== Skipped (${report.skipped.length}) ===`);
    for (const s of report.skipped) {
      lines.push(`  ${s.file} — ${s.reason}`);
    }
    lines.push('');
  }

  lines.push('Next: run `nexus report <dir> --from <major> --to 24 --out <evidenceDir> --format sarif` to open findings in VS Code Problems.');
  return lines.join('\n') + '\n';
}

/**
 * Developer-friendly, file-by-file summary of a `RunReport` (no source snippets).
 */
export function renderRunPretty(report: RunReport): string {
  const lines: string[] = [];
  lines.push(`NEXUS Run (${report.mode}) — ${path.basename(report.dir) || report.dir}`);
  lines.push(`Recipes: ${report.recipes.join(', ')}`);
  lines.push(
    `Files scanned: ${report.filesScanned} | Changed files: ${report.changed.length} | Total edits: ${report.totalEdits}`,
  );
  lines.push(
    `Sites: SAFE=${report.confidenceCounts.SAFE}, REVIEW=${report.confidenceCounts.REVIEW}, UNPROVEN=${report.confidenceCounts.UNPROVEN}`,
  );
  lines.push('');

  const grouped = groupByFile(report.sites);
  for (const [groupName, byFile] of grouped) {
    if (byFile.size === 0) continue;
    lines.push(`=== ${groupName} (${byFile.size} files) ===`);
    const files = [...byFile.keys()].sort();
    for (const file of files) {
      const items: SiteReport[] = [...byFile.get(file)!].sort((a, b) => a.startLine - b.startLine);
      const safeEdits = items.filter((s) => s.action === 'edit').length;
      const reviewLeft = items.filter((s) => s.confidence === 'REVIEW').length;
      const unprovenLeft = items.filter((s) => s.confidence === 'UNPROVEN').length;
      const parts: string[] = [];
      if (safeEdits > 0) parts.push(`${safeEdits} rewritten`);
      if (reviewLeft > 0) parts.push(`${reviewLeft} REVIEW`);
      if (unprovenLeft > 0) parts.push(`${unprovenLeft} UNPROVEN`);
      lines.push(`  ${file} — ${parts.join(', ')}`);
      for (const s of items) {
        const icon = s.action === 'edit' ? '✓' : s.confidence === 'REVIEW' ? '!' : '?';
        lines.push(`    ${icon} L${String(s.startLine).padEnd(4)} ${s.confidence.padEnd(8)} ${s.recipe} (${s.reason}) -> ${s.action}`);
      }
    }
    lines.push('');
  }

  if (report.rollbackManifest) lines.push(`Rollback manifest: ${report.rollbackManifest}`);
  if (report.mode === 'dry-run' && report.totalEdits > 0) {
    lines.push('Next: re-run with `--write --branch nexus/migrate-node-24 --commit` on a clean git tree to apply SAFE edits.');
  } else if (report.confidenceCounts.REVIEW > 0 || report.confidenceCounts.UNPROVEN > 0) {
    lines.push('Next: review remaining REVIEW / UNPROVEN sites manually, then run your test suite on Node 24.');
  } else {
    lines.push('Next: run `nexus validate <dir> --node 24` to verify tests on Node 24.');
  }
  return lines.join('\n') + '\n';
}
