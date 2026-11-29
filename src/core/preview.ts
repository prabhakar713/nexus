/**
 * Advanced Dry-Run & Change Preview (Phase 7).
 *
 * Non-mutating preview showing:
 *   - Files and lines that will change
 *   - Before / after code snippets
 *   - Dependency changes
 *   - Risk level, responsible recipe, reason, and potential side effects
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { selectRecipesForTransition, resolveRecipes } from '../recipes/all.js';
import { analyseTree, contextFor } from './runner.js';
import { planDependencyUpgrade, type UpgradeRecommendation, type UpgradeStrategy } from '../deps/planner.js';
import { evaluateMigrationRisk, type MigrationRiskReport } from '../enterprise/risk-gates.js';
import { getRecipeCatalog } from '../recipes/catalog.js';
import type { Confidence } from './confidence.js';
import type { Risk } from './recipe.js';

export interface PreviewLineChange {
  recipe: string;
  startLine: number;
  endLine: number;
  confidence: Confidence;
  risk: Risk;
  reason: string;
  beforeSnippet: string;
  afterSnippet: string;
  potentialSideEffects: string[];
}

export interface PreviewFileChange {
  file: string;
  editsCount: number;
  changes: PreviewLineChange[];
}

export interface MigrationPreviewReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  dryRun: true;
  filesThatWillChange: PreviewFileChange[];
  dependencyChanges: UpgradeRecommendation[];
  risk: MigrationRiskReport;
  totalFilesScanned: number;
  totalEdits: number;
}

function sliceLines(text: string, startLine: number, endLine: number): string {
  const lines = text.split('\n');
  const lo = Math.max(0, startLine - 1);
  const hi = Math.min(lines.length, endLine);
  return lines.slice(lo, hi).join('\n');
}

export async function generateMigrationPreview(
  dir: string,
  opts: {
    fromMajor?: number;
    toMajor?: number;
    strategy?: UpgradeStrategy;
    includeConfig?: boolean;
    recipeIds?: string[];
  } = {},
): Promise<MigrationPreviewReport> {
  const absDir = path.resolve(dir);
  const fromMajor = opts.fromMajor ?? 18;
  const toMajor = opts.toMajor ?? 24;

  const ids = opts.recipeIds ??
    selectRecipesForTransition(fromMajor, toMajor, { includeConfig: Boolean(opts.includeConfig) }).map((r) => r.id);
  const { code, config } = resolveRecipes(ids);
  const ctx = await contextFor(absDir, { target: toMajor });
  const { files, results } = await analyseTree(absDir, code, true, ctx, config);

  const catalog = getRecipeCatalog();
  const recipeRiskMap = new Map(code.map((r) => [r.id, r.risk]));
  const filesThatWillChange: PreviewFileChange[] = [];
  let totalEdits = 0;

  for (const r of results) {
    if (r.status !== 'ok' || r.rewrites === 0) continue;
    totalEdits += r.rewrites;
    const changes: PreviewLineChange[] = [];
    for (const s of r.sites) {
      if (s.confidence !== 'SAFE' || s.action !== 'edit') continue;
      const cat = catalog.explain(s.recipe);
      const beforeSnippet = sliceLines(r.before, s.startLine, s.endLine);
      const lineDelta = r.after.split('\n').length - r.before.split('\n').length;
      const afterSnippet = sliceLines(r.after, s.startLine, Math.max(s.startLine, s.endLine + lineDelta));
      changes.push({
        recipe: s.recipe,
        startLine: s.startLine,
        endLine: s.endLine,
        confidence: s.confidence,
        risk: recipeRiskMap.get(s.recipe) ?? 'low',
        reason: s.reason,
        beforeSnippet,
        afterSnippet,
        potentialSideEffects: cat?.limitations ?? [],
      });
    }
    filesThatWillChange.push({
      file: r.rel,
      editsCount: r.rewrites,
      changes,
    });
  }

  let dependencyChanges: UpgradeRecommendation[] = [];
  let nativeCount = 0;
  let peerConflicts = 0;
  if (existsSync(path.join(absDir, 'package.json'))) {
    try {
      const depPlan = await planDependencyUpgrade(absDir, {
        fromMajor,
        toMajor,
        strategy: opts.strategy ?? 'recommended',
      });
      dependencyChanges = depPlan.recommendations;
      nativeCount = depPlan.nativeModules.requiresRebuildCount;
      peerConflicts = depPlan.graphSummary.peerConflicts;
    } catch {
      // Non-fatal in preview
    }
  }

  const risk = evaluateMigrationRisk({
    criticalFindings: 0,
    highFindings: dependencyChanges.filter((d) => d.action === 'manual-review' || d.priority === 'critical').length,
    changedFiles: filesThatWillChange.length,
    v8AbiNativeModules: nativeCount,
    bankingDomainsCount: 0,
    peerConflicts,
  });

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    dryRun: true,
    filesThatWillChange,
    dependencyChanges,
    risk,
    totalFilesScanned: files.length,
    totalEdits,
  };
}

export function formatPreviewText(report: MigrationPreviewReport): string {
  const lines: string[] = [
    `NEXUS Migration Preview (Node ${report.fromMajor} -> ${report.toMajor}) [DRY-RUN]`,
    `Files scanned: ${report.totalFilesScanned} | Files changing: ${report.filesThatWillChange.length} | Total edits: ${report.totalEdits} | Risk: ${report.risk.level} (${report.risk.score})`,
    '',
  ];
  for (const f of report.filesThatWillChange) {
    lines.push(`File: ${f.file} (${f.editsCount} edit(s))`);
    for (const c of f.changes) {
      lines.push(`  [L${c.startLine}-L${c.endLine}] ${c.recipe} (${c.risk} risk) — ${c.reason}`);
      lines.push(`    - Before: ${c.beforeSnippet.replace(/\n/g, ' ')}`);
      lines.push(`    + After:  ${c.afterSnippet.replace(/\n/g, ' ')}`);
      if (c.potentialSideEffects.length > 0) {
        lines.push(`    ! Side effects: ${c.potentialSideEffects.join('; ')}`);
      }
    }
  }
  if (report.dependencyChanges.length > 0) {
    lines.push('', 'Dependency Changes:');
    for (const d of report.dependencyChanges) {
      lines.push(`  - ${d.packageName}: ${d.declaredRange ?? d.currentVersion ?? '?'} -> ${d.recommendedTarget ?? d.replacement ?? d.action} (${d.reason})`);
    }
  }
  return lines.join('\n');
}
