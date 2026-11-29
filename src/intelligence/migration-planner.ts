/**
 * Unified Migration Intelligence & Execution Planner (Phase 5).
 *
 * Synthesizes Node.js version, project structure, frameworks, package manager,
 * dependency intelligence, semantic code analysis, ordered recipes, risk score,
 * estimated complexity, intermediate hops, and validation strategy into a single
 * `MigrationExecutionPlan` BEFORE any project file is modified.
 */

import path from 'node:path';
import { scanProject } from '../scanner/index.js';
import { analyzeSemanticCompatibility, type SemanticAnalysisReport } from '../compat/semantic.js';
import { analyzeDependencyIntelligence, type DependencyIntelligenceReport } from '../deps/intelligence.js';
import { compareMigrationPaths, type PathComparisonReport } from './path-planner.js';
import { orderRecipesByDependency, selectRecipesForTransition, resolveRecipes } from '../recipes/all.js';
import { evaluateMigrationRisk, type MigrationRiskReport } from '../enterprise/risk-gates.js';
import type { UpgradeStrategy } from '../deps/planner.js';
import { resolveVersionTransition, type VersionTransitionAssessment } from './version-model.js';

export type MigrationComplexity = 'low' | 'moderate' | 'high' | 'very-high';

export interface MigrationPlanStep {
  step: number;
  phase: 'prepare' | 'dependencies' | 'codemod' | 'config' | 'validate';
  title: string;
  description: string;
  recipes?: string[];
  manualRequired: boolean;
}

export interface MigrationExecutionPlan {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  packageManager: string;
  frameworks: string[];
  recommendedPath: 'sequential' | 'direct';
  intermediateHops: Array<{ from: number; to: number }>;
  steps: MigrationPlanStep[];
  requiredRecipes: string[];
  dependencyUpgrades: Array<{ name: string; from: string | null; to: string | null; reason: string }>;
  potentialBreakingChanges: string[];
  risk: MigrationRiskReport;
  complexity: MigrationComplexity;
  manualInterventions: string[];
  validationStrategy: string[];
  semanticSummary: SemanticAnalysisReport['counts'];
  pathComparison: PathComparisonReport;
  dependencyIntelligence: DependencyIntelligenceReport;
  versionAssessment?: VersionTransitionAssessment;
  recipeSelections?: Array<{
    id: string;
    classification: 'cumulative' | 'superseded' | 'version-specific' | 'already-addressed' | 'manual-required';
    reason: string;
  }>;
}

export async function buildMigrationExecutionPlan(
  dir: string,
  opts: {
    fromMajor?: number;
    toMajor?: number;
    strategy?: UpgradeStrategy;
    bankingProfile?: boolean;
    includeConfig?: boolean;
  } = {},
): Promise<MigrationExecutionPlan> {
  const absDir = path.resolve(dir);
  const scan = await scanProject(absDir);
  const detectedMajors = scan.nodeVersions
    .map((v) => Number(String(v.declared).replace(/^[^\d]*/, '').split('.')[0]))
    .filter((n) => Number.isFinite(n) && n >= 10 && n <= 26);

  const fromMajor = opts.fromMajor ?? (detectedMajors.length > 0 ? Math.min(...detectedMajors) : 18);
  const toMajor = opts.toMajor ?? 24;

  const [semantic, depIntel, pathCmp] = await Promise.all([
    analyzeSemanticCompatibility(absDir, fromMajor, toMajor),
    analyzeDependencyIntelligence(absDir, fromMajor, toMajor, {
      strategy: opts.strategy,
      bankingProfile: opts.bankingProfile,
    }),
    compareMigrationPaths(absDir, Math.max(14, fromMajor), toMajor),
  ]);

  const rawSelected = fromMajor < toMajor
    ? selectRecipesForTransition(Math.max(14, fromMajor), toMajor, { includeConfig: opts.includeConfig !== false })
    : [];
  const codeIds = rawSelected.filter((r) => r.kind === 'code').map((r) => r.id);
  const configIds = rawSelected.filter((r) => r.kind === 'config').map((r) => r.id);
  const orderedCode = orderRecipesByDependency(resolveRecipes(codeIds).code).map((r) => r.id);
  const requiredRecipes = [...orderedCode, ...configIds];

  const dependencyUpgrades = depIntel.upgradeRequired.map((u) => ({
    name: u.name,
    from: u.currentVersion,
    to: u.targetVersion,
    reason: u.reasons.join('; '),
  }));

  const potentialBreakingChanges: string[] = [
    ...depIntel.breakingChanges.map((b) => `${b.name}: ${b.reasons.join('; ')}`),
    ...semantic.findings
      .filter((f) => f.source === 'compat' && (f.tier === 'manual' || f.tier === 'unsupported'))
      .map((f) => f.message),
  ];

  const manualInterventions: string[] = [
    ...depIntel.blocking.map((b) => `Dependency ${b.name}: ${b.reasons.join('; ')}`),
    ...depIntel.noCompatibleTarget.map((n) => `No compatible target for ${n.name}: ${n.reasons.join('; ')}`),
    ...semantic.findings
      .filter((f) => f.tier === 'manual' || f.tier === 'unsupported')
      .slice(0, 50)
      .map((f) => `${f.file ?? 'project'}${f.line ? `:${f.line}` : ''}: ${f.message}`),
  ];

  const criticalCount = semantic.counts.unsupported;
  const highCount = depIntel.blocking.length + depIntel.noCompatibleTarget.length;
  const risk = evaluateMigrationRisk({
    criticalFindings: criticalCount,
    highFindings: highCount,
    changedFiles: new Set(semantic.findings.filter((f) => f.tier === 'safe-auto' && f.file).map((f) => f.file!)).size,
    v8AbiNativeModules: depIntel.plan.nativeModules.requiresRebuildCount,
    bankingDomainsCount: opts.bankingProfile ? 1 : 0,
    peerConflicts: depIntel.graph.peerConflicts.length,
  });

  const complexity: MigrationComplexity =
    risk.level === 'Critical' || (toMajor - fromMajor) >= 8 ? 'very-high'
    : risk.level === 'High' || (toMajor - fromMajor) >= 4 ? 'high'
    : risk.level === 'Moderate' || dependencyUpgrades.length > 0 ? 'moderate'
    : 'low';

  const hops = pathCmp.recommendedMode === 'sequential'
    ? pathCmp.sequential.hops.map((h) => ({ from: h.from, to: h.to }))
    : pathCmp.direct.hops.map((h) => ({ from: h.from, to: h.to }));

  const steps: MigrationPlanStep[] = [
    {
      step: 1,
      phase: 'prepare',
      title: 'Verify clean git tree and capture baseline',
      description: `Target transition Node ${fromMajor} -> ${toMajor} (${pathCmp.recommendedMode} path, ${hops.length} hop(s)).`,
      manualRequired: false,
    },
    {
      step: 2,
      phase: 'dependencies',
      title: 'Upgrade & align dependencies',
      description: `${dependencyUpgrades.length} package upgrade(s), ${depIntel.blocking.length} blocker(s) via ${depIntel.packageManager}.`,
      manualRequired: depIntel.blocking.length > 0 || depIntel.noCompatibleTarget.length > 0,
    },
    {
      step: 3,
      phase: 'codemod',
      title: 'Execute AST migration recipes in dependency order',
      description: `Apply ${orderedCode.length} ordered AST codemod recipe(s) with dry-run preview first.`,
      recipes: orderedCode,
      manualRequired: false,
    },
    {
      step: 4,
      phase: 'config',
      title: 'Align runtime & CI/Docker configurations',
      description: `Apply ${configIds.length} configuration recipe(s) for Node ${toMajor}.`,
      recipes: configIds,
      manualRequired: false,
    },
    {
      step: 5,
      phase: 'validate',
      title: 'Run 8-stage validation & quality gates',
      description: 'Verify syntax, typecheck, dependency integrity, framework compat, lint, tests, build, and runtime startup.',
      manualRequired: manualInterventions.length > 0,
    },
  ];

  const validationStrategy = [
    'Syntax & AST round-trip verification on all modified files',
    'TypeScript type checking (tsc --noEmit) when tsconfig.json is present',
    `Lockfile & dependency integrity verification (${depIntel.packageManager})`,
    'Automated test suite, build, and target Node.js runtime startup probe',
  ];
  if (pathCmp.recommendedMode === 'sequential') {
    validationStrategy.push('Run validation checkpoint after each intermediate LTS hop');
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    packageManager: depIntel.packageManager,
    frameworks: depIntel.frameworks.detected.map((f) => f.packageName),
    recommendedPath: pathCmp.recommendedMode,
    intermediateHops: hops,
    steps,
    requiredRecipes,
    dependencyUpgrades,
    potentialBreakingChanges,
    risk,
    complexity,
    manualInterventions,
    validationStrategy,
    semanticSummary: semantic.counts,
    pathComparison: pathCmp,
    dependencyIntelligence: depIntel,
    versionAssessment: resolveVersionTransition(fromMajor, toMajor),
    recipeSelections: [
      ...rawSelected.map((r) => {
        const totalSemanticFindings = Object.values(semantic.counts).reduce((a, b) => a + b, 0);
        const alreadyAddressed = totalSemanticFindings === 0 && r.kind === 'code';
        return {
          id: r.id,
          classification: (
            alreadyAddressed
              ? 'already-addressed'
              : r.appliesTo === toMajor
                ? 'version-specific'
                : 'cumulative'
          ) as 'cumulative' | 'superseded' | 'version-specific' | 'already-addressed' | 'manual-required',
          reason: alreadyAddressed
            ? `${r.reason} (no active semantic findings detected; likely already addressed)`
            : r.reason,
        };
      }),
      ...manualInterventions.map((m, i) => ({
        id: `manual-${i + 1}`,
        classification: 'manual-required' as const,
        reason: m,
      })),
    ],
  };
}
