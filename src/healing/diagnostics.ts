/**
 * Autonomous Migration Diagnostics & Explainability Report (Prompt 9 Sections 2 & 13).
 *
 * Composes scanProject(), analyzeCompatibility(), planDependencyUpgrade(),
 * detectRecipeConflicts(), and evaluateMigrationRisk() into one structured JSON +
 * human-readable Markdown report.
 */

import path from 'node:path';
import { scanProject } from '../scanner/index.js';
import { analyzeCompatibility } from '../compat/analyzer.js';
import { planDependencyUpgrade } from '../deps/planner.js';
import { selectRecipesForTransition } from '../recipes/all.js';
import { detectRecipeConflicts } from '../core/recipe-conflicts.js';
import { evaluateMigrationRisk, type MigrationRiskReport } from '../enterprise/risk-gates.js';

export interface DiagnosticsReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  generatedAt: string;
  environment: {
    packageManager: string | null;
    hasTypescript: boolean;
    moduleType: string | null;
    declaredNodeVersions: Array<{ file: string; declared: string; kind: string }>;
  };
  frameworksDetected: string[];
  selectedRecipes: Array<{ id: string; kind: string; appliesTo: number; reason: string }>;
  conflicts: Array<{ kind: string; recipes: string[]; message: string }>;
  compatSummary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    informational: number;
    autoFixable: number;
    manualOnly: number;
  };
  dependencyRecommendations: number;
  approvalGates: string[];
  risk: MigrationRiskReport;
}

export async function runAutonomousDiagnostics(
  dir: string,
  fromMajor = 18,
  toMajor = 24,
  opts: { bankingProfile?: boolean } = {},
): Promise<DiagnosticsReport> {
  const absDir = path.resolve(dir);
  const scan = await scanProject(absDir);
  const compat = await analyzeCompatibility(absDir, fromMajor, toMajor);
  const depPlan = await planDependencyUpgrade(absDir, {
    fromMajor,
    toMajor,
    strategy: 'recommended',
    bankingProfile: Boolean(opts.bankingProfile),
  });
  const selectedRecipes = selectRecipesForTransition(fromMajor, toMajor, { includeConfig: true });
  const conflictRep = await detectRecipeConflicts(selectedRecipes.map((r) => r.id), absDir);

  const risk = evaluateMigrationRisk({
    criticalFindings: compat.summary.critical,
    highFindings: compat.summary.high,
    changedFiles: new Set(compat.findings.map((f) => f.filePath).filter(Boolean)).size,
    v8AbiNativeModules: depPlan.nativeModules.requiresRebuildCount,
    bankingDomainsCount: depPlan.bankingProfile?.domainsDetected.length ?? 0,
    peerConflicts: depPlan.graphSummary.peerConflicts,
  });

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    generatedAt: new Date().toISOString(),
    environment: {
      packageManager: scan.packageManager,
      hasTypescript: scan.hasTypescript,
      moduleType: scan.moduleType,
      declaredNodeVersions: scan.nodeVersions.map((nv) => ({ file: nv.file, declared: nv.declared, kind: nv.kind })),
    },
    frameworksDetected: depPlan.frameworks.detected.map((f) => f.displayName),
    selectedRecipes,
    conflicts: conflictRep.conflicts.map((c) => ({ kind: c.kind, recipes: c.recipes, message: c.message })),
    compatSummary: compat.summary,
    dependencyRecommendations: depPlan.recommendations.length,
    approvalGates: depPlan.approvalGates,
    risk,
  };
}

export function renderDiagnosticsMarkdown(r: DiagnosticsReport): string {
  return [
    `# NEXUS Autonomous Migration Diagnostics`,
    ``,
    `**Project:** \`${r.dir}\``,
    `**Transition:** Node ${r.fromMajor} → ${r.toMajor}`,
    `**Overall Risk:** ${r.risk.level} (score ${r.risk.score})`,
    ``,
    `## 1. Environment & Frameworks`,
    `- Package manager: ${r.environment.packageManager ?? 'unknown'}`,
    `- TypeScript: ${r.environment.hasTypescript ? 'Yes' : 'No'}`,
    `- Frameworks: ${r.frameworksDetected.length > 0 ? r.frameworksDetected.join(', ') : 'None detected'}`,
    ``,
    `## 2. Selected Recipes (${r.selectedRecipes.length})`,
    ...r.selectedRecipes.slice(0, 15).map((s) => `- \`${s.id}\`: ${s.reason}`),
    ``,
    `## 3. Compatibility & Risk Summary`,
    `- Critical: ${r.compatSummary.critical} | High: ${r.compatSummary.high} | Medium: ${r.compatSummary.medium} | Low: ${r.compatSummary.low}`,
    `- Auto-fixable: ${r.compatSummary.autoFixable} | Manual review: ${r.compatSummary.manualOnly}`,
    `- Recipe conflicts: ${r.conflicts.length}`,
    `- Dependency recommendations: ${r.dependencyRecommendations}`,
    `- Approval gates: ${r.approvalGates.length}`,
  ].join('\n') + '\n';
}
