import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { defineRecipe, rewriteText, type Recipe } from '../core/recipe.js';
import { resolveExpression } from '../core/binding.js';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';

export { defineRecipe, rewriteText, resolveExpression };

export type RecipeFixtureCategory = 'positive' | 'negative' | 'edge' | 'regression';

export interface RecipeFixture {
  name: string;
  code: string;
  expected?: string;
  shouldChange: boolean;
  category?: RecipeFixtureCategory;
}

export interface RecipeFixtureResult {
  passed: boolean;
  total: number;
  failed: number;
  byCategory: Record<RecipeFixtureCategory, { total: number; passed: number }>;
  cases: Array<{ name: string; category: RecipeFixtureCategory; ok: boolean; reason?: string }>;
}

/** Verify recipe correctness, lookalike safety, edge cases, regressions, and idempotency across fixtures. */
export function runRecipeFixtureTests(recipe: Recipe, fixtures: readonly RecipeFixture[]): RecipeFixtureResult {
  const cases: RecipeFixtureResult['cases'] = [];
  const byCategory: RecipeFixtureResult['byCategory'] = {
    positive: { total: 0, passed: 0 },
    negative: { total: 0, passed: 0 },
    edge: { total: 0, passed: 0 },
    regression: { total: 0, passed: 0 },
  };
  for (const fx of fixtures) {
    const cat: RecipeFixtureCategory = fx.category ?? (fx.shouldChange ? 'positive' : 'negative');
    byCategory[cat].total++;
    const first = rewriteText(recipe.analyse, 'fixture.js', fx.code);
    if (fx.shouldChange && first.edits === 0) {
      cases.push({ name: fx.name, category: cat, ok: false, reason: 'expected edits > 0, got 0' });
      continue;
    }
    if (!fx.shouldChange && first.edits > 0) {
      cases.push({ name: fx.name, category: cat, ok: false, reason: `expected 0 edits on lookalike, got ${first.edits}` });
      continue;
    }
    if (fx.expected !== undefined && first.text !== fx.expected) {
      cases.push({ name: fx.name, category: cat, ok: false, reason: 'rewritten output differed from expected' });
      continue;
    }
    // Idempotency invariant
    const second = rewriteText(recipe.analyse, 'fixture.js', first.text);
    if (second.edits !== 0 || second.text !== first.text) {
      cases.push({ name: fx.name, category: cat, ok: false, reason: 'recipe is not idempotent on second pass' });
      continue;
    }
    byCategory[cat].passed++;
    cases.push({ name: fx.name, category: cat, ok: true });
  }
  const failed = cases.filter((c) => !c.ok).length;
  return { passed: failed === 0, total: cases.length, failed, byCategory, cases };
}

const FORBIDDEN_RECIPE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\bnode:fs\b|require\(['"]fs['"]\)|from\s+['"]fs['"]/, reason: 'recipes must be pure: forbidden fs import (node:fs)' },
  { re: /\bnode:(?:http|https|net|tls|dgram|dns)\b/, reason: 'recipes must be pure: forbidden network import' },
  { re: /\b(?:node:)?child_process\b/, reason: 'recipes must be pure: forbidden child_process import' },
  { re: /\bMath\.random\s*\(/, reason: 'recipes must be deterministic: Math.random() is forbidden' },
  { re: /\bDate\.now\s*\(/, reason: 'recipes must be deterministic: Date.now() is forbidden' },
  { re: /\beval\s*\(|new\s+Function\s*\(/, reason: 'dynamic code evaluation (eval / new Function) is forbidden' },
];

export function lintRecipeSource(sourceText: string, fileName = 'recipe.ts'): { ok: boolean; file: string; errors: string[] } {
  const errors: string[] = [];
  for (const rule of FORBIDDEN_RECIPE_PATTERNS) {
    if (rule.re.test(sourceText)) errors.push(rule.reason);
  }
  if (!/\bid\s*:/.test(sourceText)) errors.push('recipe must declare an `id` field');
  if (!/\banalyse\s*\(/.test(sourceText) && !/defineRecipe\s*\(/.test(sourceText)) {
    errors.push('recipe must define an `analyse(sf, ctx)` function or use `defineRecipe(...)`');
  }
  if (!/(resolveExpression|calleeTarget|resolvedBindings|defineRecipe)/.test(sourceText)) {
    errors.push('recipe should use binding resolution helpers (`resolveExpression`, `calleeTarget`, or `defineRecipe`) instead of raw regexes');
  }
  return { ok: errors.length === 0, file: fileName, errors };
}

export function lintRecipeFile(filePath: string): { ok: boolean; file: string; errors: string[] } {
  const abs = path.resolve(filePath);
  return lintRecipeSource(readFileSync(abs, 'utf8'), abs);
}

export function scaffoldRecipeFiles(id: string): { recipeFile: string; testFile: string; recipeSource: string; testSource: string } {
  const safeName = id.replace(/[^a-z0-9._-]/gi, '-');
  const recipeSource = [
    "import { SyntaxKind } from 'ts-morph';",
    "import { defineRecipe, resolveExpression } from '../core/binding-compat-sdk.js';",
    '',
    'export const recipe = defineRecipe(',
    '  {',
    `    id: ${JSON.stringify(id)},`,
    `    description: ${JSON.stringify(`Binding-aware recipe ${id}`)},`,
    '    appliesTo: 24,',
    "    risk: 'low',",
    '    bankingSensitive: false,',
    '  },',
    '  (sf) => {',
    '    const sites = [];',
    '    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {',
    '      const res = resolveExpression(sf, call.getExpression());',
    '      if (!res) continue;',
    '      // Add binding-proven SAFE Site edits here',
    '    }',
    '    return sites;',
    '  },',
    ');',
    '',
  ].join('\n');

  const testSource = [
    "import { describe, expect, it } from 'vitest';",
    `import { rewriteText } from '../core/recipe.js';`,
    `import recipe from './${safeName}.js';`,
    '',
    `describe(${JSON.stringify(id)}, () => {`,
    "  it('rewrites bound APIs and ignores lookalikes cleanly', () => {",
    "    const out = rewriteText(recipe.analyse, 'sample.js', 'const x = 1;\\n');",
    '    expect(out.edits).toBe(0);',
    '  });',
    '});',
    '',
  ].join('\n');

  return {
    recipeFile: `${safeName}.ts`,
    testFile: `${safeName}.test.ts`,
    recipeSource,
    testSource,
  };
}

export interface ExportedAlias {
  file: string;
  exportName: string;
  module: string;
  member: string;
}

export interface CrossFileAliasHit {
  file: string;
  line: number;
  importedFrom: string;
  exportName: string;
  module: string;
  member: string;
}

/** 2-pass project scanner (`T163`): Pass 1 collects exported Node-module aliases; Pass 2 resolves cross-file callers. */
export async function scanProjectTwoPass(projectDir: string): Promise<{
  dir: string;
  filesScanned: number;
  exportedAliases: ExportedAlias[];
  crossFileFindings: CrossFileAliasHit[];
}> {
  const root = path.resolve(projectDir);
  const files = await listSourceFiles(root);
  const project = newAnalysisProject();
  const parsedFiles = new Map<string, ReturnType<typeof project.createSourceFile>>();

  for (const rel of files) {
    const read = readSourceFile(path.join(root, rel));
    if (read.status !== 'ok') continue;
    const normRel = rel.replace(/\\/g, '/');
    parsedFiles.set(normRel, project.createSourceFile('/' + normRel, read.text, { overwrite: true }));
  }

  // Pass 1: accumulate exported built-in aliases (`exports.X = url.parse` / `export const X = ...`)
  const exportedAliases: ExportedAlias[] = [];
  const aliasLookup = new Map<string, Map<string, ExportedAlias>>();

  for (const [rel, sf] of parsedFiles.entries()) {
    const fileMap = new Map<string, ExportedAlias>();
    for (const bin of sf.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (bin.getOperatorToken().getText() !== '=') continue;
      const lhs = bin.getLeft();
      if (!Node.isPropertyAccessExpression(lhs)) continue;
      const recv = lhs.getExpression().getText();
      if (recv !== 'exports' && recv !== 'module.exports') continue;
      const exportName = lhs.getName();
      const rhs = bin.getRight();
      const res = resolveExpression(rhs);
      if (res.kind === 'module' && res.ref.imported) {
        const entry: ExportedAlias = { file: rel, exportName, module: res.ref.module, member: res.ref.imported };
        exportedAliases.push(entry);
        fileMap.set(exportName, entry);
      } else if (Node.isPropertyAccessExpression(rhs)) {
        const base = resolveExpression(rhs.getExpression());
        if (base.kind === 'module') {
          const entry: ExportedAlias = { file: rel, exportName, module: base.ref.module, member: rhs.getName() };
          exportedAliases.push(entry);
          fileMap.set(exportName, entry);
        }
      }
    }
    aliasLookup.set(rel, fileMap);
  }

  // Pass 2: resolve relative imports/requires of those exported aliases across files
  const crossFileFindings: CrossFileAliasHit[] = [];
  for (const [rel, sf] of parsedFiles.entries()) {
    const boundImports = new Map<string, ExportedAlias>();

    for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const init = vd.getInitializer();
      if (!init || !Node.isCallExpression(init) || init.getExpression().getText() !== 'require') continue;
      const specNode = init.getArguments()[0];
      if (!specNode || !Node.isStringLiteral(specNode)) continue;
      const spec = specNode.getLiteralValue();
      if (!spec.startsWith('.')) continue;

      const basePosix = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      const candidates = [basePosix, `${basePosix}.js`, `${basePosix}.ts`, `${basePosix}/index.js`, `${basePosix}/index.ts`];
      const targetRel = candidates.find((c) => aliasLookup.has(c));
      if (!targetRel) continue;
      const exportsMap = aliasLookup.get(targetRel)!;
      const nameNode = vd.getNameNode();
      if (Node.isObjectBindingPattern(nameNode)) {
        for (const el of nameNode.getElements()) {
          const origName = el.getPropertyNameNode()?.getText() ?? el.getName();
          const localName = el.getName();
          const hit = exportsMap.get(origName);
          if (hit) boundImports.set(localName, hit);
        }
      }
    }

    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isIdentifier(callee)) continue;
      const resolved = boundImports.get(callee.getText());
      if (resolved) {
        crossFileFindings.push({
          file: rel,
          line: call.getStartLineNumber(),
          importedFrom: resolved.file,
          exportName: resolved.exportName,
          module: resolved.module,
          member: resolved.member,
        });
      }
    }
  }

  exportedAliases.sort((a, b) => a.file.localeCompare(b.file) || a.exportName.localeCompare(b.exportName));
  crossFileFindings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { dir: root, filesScanned: parsedFiles.size, exportedAliases, crossFileFindings };
}

export {
  analyzeCompatibilityV2,
  type CompatibilityReportV2,
  type CompatibilityV2Options,
  type IntelligentFinding,
} from '../compat/engine-v2.js';
export {
  CompatRuleRegistry,
  createDefaultCompatRegistry,
  DEFAULT_COMPAT_REGISTRY,
  type CompatibilityRuleV2,
  type DetectionStrategy,
  type RuleDomain,
} from '../compat/rule-registry.js';
export {
  buildEnterpriseMigrationReport,
  evaluateCiPolicyGates,
  renderEnterpriseReport,
  scoreMigrationReadiness,
  DEFAULT_SCORING_WEIGHTS,
  type CertaintyLevel,
  type CiPolicyConfig,
  type CiPolicyGateResult,
  type EnterpriseMigrationReport,
  type EnterpriseReportFormat,
  type FindingExplanation,
  type ReadinessScoreReport,
  type RemediationClass,
  type RiskClassification,
  type ScoreFactorBreakdown,
  type ScoringWeights,
  type UnifiedFinding,
  type UnifiedSeverity,
} from '../reporting/intelligence-report.js';
export {
  buildHardenedDockerArgs,
  cleanupIsolatedWorkspace,
  copyToIsolatedWorkspace,
  resolveRuntimeImage,
  runInIsolatedRuntime,
  SUPPORTED_VALIDATION_MAJORS,
  type ContainerCommandRunner,
  type ContainerRuntimeSpec,
  type IsolatedExecOptions,
  type IsolatedExecResult,
} from '../runtime/isolated-runner.js';
export {
  runIsolatedValidationPipeline,
  type BaselineComparisonItem,
  type ComparisonDelta,
  type Pipeline15StageName,
  type StageResultRecord,
  type ValidationOutcome,
  type ValidationPipelineV2Options,
  type ValidationPipelineV2Report,
} from '../runtime/validation-orchestrator.js';
export {
  analyzeEcosystemDependencies,
  createHttpsRegistryProvider,
  validateRegistryUrl,
  NODE_MAJORS,
  type EcosystemAnalysisOptions,
  type EcosystemDependencyReport,
  type LockfileHealthReport,
  type NodeCompatibilityStatus,
  type PackageEcosystemAssessment,
  type RecommendationCategory,
  type RegistryMetadataProvider,
  type RegistryPackageMetadata,
} from '../deps/ecosystem-intel.js';
export {
  analyzeAstProject,
  createDefaultAstRegistry,
  DEFAULT_AST_REGISTRY,
  hasCandidateAstTokens,
  AstRuleRegistry,
  type AstAnalysisResult,
  type AstFindingV2,
  type AstProjectOptions,
  type AstRule,
} from '../ast/intelligence.js';
export {
  buildMigrationTransitionMatrix,
  discoverNodeRuntimes,
  SUPPORTED_NODE_MAJORS,
  type DiscoveredRuntime,
  type MigrationTransition,
  type RuntimeDiscoveryReport,
  type SupportedNodeMajor,
} from '../e2e/runtime-discovery.js';
export {
  compareMigrationBehavior,
  type BehaviorDimensionSnapshot,
  type DimensionComparison,
  type MigrationRegressionComparison,
  type RegressionOutcomeClass,
  type RuntimeBehaviorSnapshot,
} from '../e2e/regression-comparator.js';
export {
  runE2eOrchestration,
  runE2eScenario,
  type ConsolidatedE2eReport,
  type E2eScenarioOutcome,
  type E2eScenarioResult,
  type E2eScenarioSpec,
} from '../e2e/orchestrator.js';
export {
  DEFAULT_SENSITIVE_EXCLUSIONS,
  ProductionPlatformConfigSchema,
  scanRepositoryBounded,
  validateArchiveEntryPath,
  validateProductionConfig,
  validateSafeRepoPath,
  type BoundedScanOptions,
  type BoundedScanResult,
  type ProductionPlatformConfig,
} from '../security/repo-guard.js';
export {
  NexusLogger,
  NexusMetricsCollector,
  type LogSeverity,
  type NexusMetricsSnapshot,
  type StructuredLogEntry,
} from '../observability/telemetry.js';
export {
  BoundedExecutionPool,
  classifyFailure,
  runWithRetry,
  type FailureClass,
  type RetryOptions,
} from '../resilience/execution-guard.js';
export {
  anonymizeProjectId,
  buildIntelligenceDashboardSummary,
  calibrateConfidence,
  compareKnowledgeVersions,
  CrossProjectPatternStore,
  explainFindingSafely,
  INTELLIGENCE_VERSIONS,
  MigrationOutcomeStore,
  queryVersionedKnowledgeBase,
  rankRecommendationsWithRationale,
  type AiAssistedExplanation,
  type CalibrationObservation,
  type ConfidenceCalibrationReport,
  type CrossProjectPattern,
  type FeedbackEventKind,
  type IntelligenceVersionManifest,
  type MigrationOutcomeRecord,
  type RankableRecommendation,
  type RankedRecommendation,
  type RecipeEffectivenessStats,
  type VersionedKbEntry,
} from '../intelligence/migration-intelligence.js';
export {
  analyzeFrameworkAndTsIntelligence,
  analyzeFrameworkAstPatterns,
  analyzeTypeScriptConfigDeep,
  detectTechnologyStack,
  filterFrameworkFindings,
  type DetectedTechnology,
  type FindingDomainFilter,
  type FrameworkAstPatternHit,
  type FrameworkFinding,
  type FrameworkValidationProfile,
  type TechnologyStackReport,
  type TypeScriptConfigSummary,
} from '../intelligence/framework-intelligence.js';
export {
  authorizeGovernanceAction,
  evaluateGovernanceCompliance,
  GovernanceAuditLog,
  resolveEffectivePolicies,
  type CiComplianceOutcome,
  type GovernanceAuditRecord,
  type GovernanceCategory,
  type GovernanceComplianceReport,
  type GovernanceEnforcementMode,
  type GovernancePolicy,
  type GovernancePolicyConditions,
  type GovernanceScopeLevel,
  type GovernanceSeverity,
  type GovernanceViolation,
  type PolicyConflict,
  type PolicyException,
} from '../enterprise/compliance-governance.js';
export {
  EnterprisePluginRuntime,
  generatePluginTemplate,
  type CustomCompatFinding,
  type CustomCompatRule,
  type CustomCompatRuleContext,
  type EnterprisePluginGovernancePolicy,
  type PluginLifecycleState,
  type PluginRuntimeRecord,
} from '../plugins/enterprise-runtime.js';
export {
  INTERNAL_COMPAT_PLUGIN_MANIFEST,
  internalLegacyCryptoRule,
} from '../plugins/examples/internal-compat-rule-plugin.js';
export {
  CUSTOM_RECIPE_PLUGIN_MANIFEST,
  customBufferAllocRecipe,
} from '../plugins/examples/custom-recipe-plugin.js';
export {
  createSnapshotRegistryProvider,
  parseRegistrySnapshotFile,
  type RegistrySnapshotEntry,
} from '../deps/snapshot-import.js';
export {
  analyzeHelmAndK8s,
  type HelmK8sFinding,
  type HelmK8sReport,
} from '../scanner/helm-analyzer.js';
export {
  compareInventoryBaselines,
  type InventoryBaselineDiff,
  type InventorySnapshotLike,
} from '../inventory/compare.js';
export {
  runCheckpointedSteps,
  type CheckpointedRunResult,
  type CheckpointedStep,
} from '../enterprise/transaction.js';
export {
  evaluateMigrationStatus,
  type CheckOutcome,
  type MandatoryCheckRecord,
  type MigrationLifecycleStatus,
  type MigrationStatusEvaluation,
} from '../reporting/status-model.js';
export {
  NODE_DEPRECATION_COVERAGE_MATRIX,
  verifyRuleCoverageMatrix,
  type DeprecationCoverageEntry,
} from '../compat/rule-coverage-matrix.js';
export {
  toEightFieldEvidence,
  type EightFieldEvidenceRecommendation,
} from '../reporting/evidence-template.js';
