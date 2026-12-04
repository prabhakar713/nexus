/**
 * Intelligent Migration Scoring, Explainability & Enterprise Reporting Engine (Task 8).
 *
 * Unifies findings from:
 *  - `analyzeCompatibilityV2` (Scanner + Detect + AST + Deps)
 *  - `analyzeEcosystemDependencies` (Multi-version 14..24 dependency & native matrix)
 *  - `runIsolatedValidationPipeline` (Optional 15-stage runtime validation results)
 *
 * Strictly separates:
 *  - Severity vs Confidence vs Certainty
 *  - Readiness Score vs Analysis Completeness vs Validation Status
 * Unknowns NEVER silently count as Passed, and 0 findings without validation never scores 100/100.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';
import type { Confidence } from '../core/confidence.js';
import { analyzeCompatibilityV2, type CompatibilityReportV2 } from '../compat/engine-v2.js';
import { analyzeEcosystemDependencies, type EcosystemDependencyReport, type RegistryMetadataProvider } from '../deps/ecosystem-intel.js';
import type { ValidationOutcome, ValidationPipelineV2Report } from '../runtime/validation-orchestrator.js';
import { NEXUS_VERSION } from '../core/version.js';
import {
  evaluateMigrationStatus,
  type CheckOutcome,
  type MandatoryCheckRecord,
  type MigrationStatusEvaluation,
} from './status-model.js';
import {
  toEightFieldEvidence,
  type EightFieldEvidenceRecommendation,
} from './evidence-template.js';

export type UnifiedSeverity = 'critical' | 'high' | 'medium' | 'low' | 'informational' | 'unknown';
export type CertaintyLevel =
  | 'confirmed-incompatibility'
  | 'probable-incompatibility'
  | 'potential-concern'
  | 'informational'
  | 'unknown';
export type RemediationClass =
  | 'automatically-fixable'
  | 'automatically-fixable-with-approval'
  | 'developer-intervention-required'
  | 'informational-only'
  | 'unknown-or-insufficient-evidence';

export interface FindingExplanation {
  whatDetected: string;
  whereDetected: string;
  whyItMatters: string;
  potentialImpact: string;
  recommendedSolution: string;
  autoFixClassification: RemediationClass;
  howToVerify: string;
}

export interface RiskClassification {
  overallRisk: 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational' | 'Unknown';
  severity: UnifiedSeverity;
  likelihood: 'high' | 'medium' | 'low' | 'unknown';
  confidence: Confidence;
  impact: string;
  blastRadius: 'repo-wide' | 'service-wide' | 'module-local' | 'dev-only';
  remediationEffort: 'low' | 'medium' | 'high';
  rationale: string;
}

export interface UnifiedFinding {
  findingId: string;
  ruleId: string;
  category: string;
  title: string;
  description: string;
  sourceMajor: number;
  targetMajor: number;
  file: string;
  line: number;
  column: number;
  detectionMethod: 'ast' | 'semantic' | 'config' | 'dependency' | 'native' | 'runtime';
  severity: UnifiedSeverity;
  confidence: Confidence;
  certainty: CertaintyLevel;
  evidenceSources: string[];
  dependencyInfo?: {
    name: string;
    installedVersion: string | null;
    recommendedVersion: string | null;
    targetCompat: string;
  };
  runtimeImpact: string;
  remediation: string;
  recipeIds: string[];
  remediationClass: RemediationClass;
  validationStatus: ValidationOutcome | 'not-run';
  documentationUrls: string[];
  explanation: FindingExplanation;
  risk: RiskClassification;
  analyzedAt: string;
}

export interface ScoringWeights {
  version: string;
  runtimeCompatibility: number;
  dependencyCompatibility: number;
  nativeModules: number;
  configuration: number;
  migrationCoverage: number;
  manualRemediation: number;
  validation: number;
  evidenceQuality: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  version: '1.0.0',
  runtimeCompatibility: 20,
  dependencyCompatibility: 20,
  nativeModules: 10,
  configuration: 10,
  migrationCoverage: 10,
  manualRemediation: 10,
  validation: 10,
  evidenceQuality: 10,
};

export interface ScoreFactorBreakdown {
  factor: keyof Omit<ScoringWeights, 'version'>;
  maxPoints: number;
  earnedPoints: number;
  summary: string;
}

export interface ReadinessScoreReport {
  modelVersion: string;
  readinessScore: number;
  analysisCompletenessPct: number;
  evidenceConfidence: 'High' | 'Medium' | 'Low';
  validationStatus: ValidationOutcome | 'not-run';
  breakdown: ScoreFactorBreakdown[];
  whatIfResolving: (findingId: string) => { findingId: string; projectedScore: number; delta: number };
}

export interface CiPolicyConfig {
  maxCriticalFindings?: number;
  maxHighRiskDeps?: number;
  requireValidationPass?: boolean;
  minCompletenessPct?: number;
  requireApprovalForAutoHighRisk?: boolean;
}

export interface CiPolicyGateResult {
  passed: boolean;
  exitCode: 0 | 1;
  gates: Array<{ name: string; passed: boolean; detail: string }>;
}

export interface EnterpriseMigrationReport {
  schema: 1;
  nexusVersion: string;
  generatedAt: string;
  projectDir: string;
  fromMajor: number;
  targetMajor: number;
  findings: UnifiedFinding[];
  scoring: ReadinessScoreReport;
  policyResult: CiPolicyGateResult;
  executiveSummary: {
    projectDir: string;
    currentNode: number;
    targetNode: number;
    readinessScore: number;
    analysisCompletenessPct: number;
    evidenceConfidence: string;
    validationStatus: string;
    criticalUnresolved: number;
    highRiskDeps: number;
    autoFixesAvailable: number;
    manualActionsRequired: number;
    keyBlockers: string[];
    nextSteps: string[];
  };
  engineeringReport: {
    totalFindings: number;
    bySeverity: Record<UnifiedSeverity, number>;
    byCertainty: Record<CertaintyLevel, number>;
    manualRemediationSteps: Array<{ findingId: string; file: string; line: number; action: string }>;
  };
  fileLevelReport: Array<{
    file: string;
    line: number;
    ruleId: string;
    severity: UnifiedSeverity;
    confidence: Confidence;
    explanation: string;
    suggestedFix: string;
    recipeIds: string[];
    validationStatus: string;
  }>;
  dependencyReport: EcosystemDependencyReport['packages'];
  migrationExecutionReport: {
    sourceMajor: number;
    targetMajor: number;
    validationStages: ValidationPipelineV2Report['stages'];
    rollbackManifestPath: string | null;
  };
  runtimeValidationMatrix: Array<{
    runtime: number;
    status: ValidationOutcome | 'not-run';
    notes: string;
  }>;
  migrationStatus: MigrationStatusEvaluation;
  evidenceRecommendations: EightFieldEvidenceRecommendation[];
  notEvaluated: {
    packages: string[];
    checks: string[];
  };
}

function mapSeverity(raw: string): UnifiedSeverity {
  if (raw === 'error' || raw === 'must-fix') return 'critical';
  if (raw === 'requires-testing') return 'high';
  if (raw === 'warning' || raw === 'verify') return 'medium';
  if (raw === 'recommended') return 'low';
  if (raw === 'info') return 'informational';
  return 'unknown';
}

function mapCertainty(sev: UnifiedSeverity, conf: Confidence): CertaintyLevel {
  if (sev === 'unknown' || conf === 'UNPROVEN') return 'unknown';
  if (sev === 'critical' && conf === 'SAFE') return 'confirmed-incompatibility';
  if ((sev === 'critical' || sev === 'high') && conf === 'REVIEW') return 'probable-incompatibility';
  if (sev === 'informational') return 'informational';
  return 'potential-concern';
}

function classifyRemediation(autoFix: boolean, sev: UnifiedSeverity, conf: Confidence): RemediationClass {
  if (sev === 'unknown') return 'unknown-or-insufficient-evidence';
  if (sev === 'informational') return 'informational-only';
  if (autoFix && conf === 'SAFE') return 'automatically-fixable';
  if (autoFix) return 'automatically-fixable-with-approval';
  return 'developer-intervention-required';
}

function buildRisk(
  sev: UnifiedSeverity,
  conf: Confidence,
  domain: string,
  autoFix: boolean,
  file: string,
): RiskClassification {
  const likelihood: RiskClassification['likelihood'] =
    conf === 'SAFE' && (sev === 'critical' || sev === 'high') ? 'high'
    : conf === 'REVIEW' ? 'medium'
    : conf === 'UNPROVEN' ? 'unknown'
    : 'low';
  const blastRadius: RiskClassification['blastRadius'] =
    domain === 'runtime' || domain === 'dependency' || domain === 'native' ? 'service-wide'
    : file.includes('test') ? 'dev-only'
    : 'module-local';
  const remediationEffort: RiskClassification['remediationEffort'] =
    autoFix ? 'low' : sev === 'critical' || domain === 'native' ? 'high' : 'medium';

  const overallRisk: RiskClassification['overallRisk'] =
    sev === 'critical' ? 'Critical'
    : sev === 'high' ? 'High'
    : sev === 'medium' ? 'Medium'
    : sev === 'low' ? 'Low'
    : sev === 'informational' ? 'Informational'
    : 'Unknown';

  return {
    overallRisk,
    severity: sev,
    likelihood,
    confidence: conf,
    impact: domain === 'native' ? 'Native ABI compilation/load failure' : domain === 'dependency' ? 'Package runtime/engine incompatibility' : 'Runtime API throw or behavior drift',
    blastRadius,
    remediationEffort,
    rationale: `Severity=${sev}, Confidence=${conf}, BlastRadius=${blastRadius}, Effort=${remediationEffort}`,
  };
}

export function scoreMigrationReadiness(
  findings: UnifiedFinding[],
  deps: EcosystemDependencyReport,
  validation: ValidationPipelineV2Report | null,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
): ReadinessScoreReport {
  const apiIssues = findings.filter((f) => f.detectionMethod === 'ast' || f.detectionMethod === 'semantic');
  const critApi = apiIssues.filter((f) => f.severity === 'critical').length;
  const highApi = apiIssues.filter((f) => f.severity === 'high' || f.severity === 'medium').length;
  const runtimeScore = Math.max(0, weights.runtimeCompatibility - critApi * 6 - highApi * 2);

  const incompatDeps = deps.summary.incompatible;
  const unknownDeps = deps.summary.unknownCompatibility;
  // Unknown NEVER counts as full pass: deducts 0.5 per unknown dep up to half of weight
  const depPenalty = incompatDeps * 5 + Math.min(weights.dependencyCompatibility * 0.5, unknownDeps * 1);
  const depScore = Math.max(0, Math.round(weights.dependencyCompatibility - depPenalty));

  const v8Native = deps.packages.filter((p) => p.nativeAddonRisk?.abiKind === 'v8-abi').length;
  const nativeScore = Math.max(0, weights.nativeModules - v8Native * 5 - (deps.summary.nativeModules - v8Native) * 1);

  const cfgIssues = findings.filter((f) => f.detectionMethod === 'config').length;
  const cfgScore = Math.max(0, weights.configuration - cfgIssues * 3);

  const fixableRatio = findings.length === 0 ? 1 : findings.filter((f) => f.recipeIds.length > 0).length / findings.length;
  const migrationCoverageScore = Math.round(weights.migrationCoverage * fixableRatio);

  const manualCount = findings.filter((f) => f.remediationClass === 'developer-intervention-required').length;
  const manualScore = Math.max(0, weights.manualRemediation - manualCount * 2);

  const validationStatus: ValidationOutcome | 'not-run' = validation ? validation.overallOutcome : 'not-run';
  // Never award full validation points if validation was not run or skipped!
  const validationScore =
    validationStatus === 'passed' ? weights.validation
    : validationStatus === 'partially-passed' ? Math.round(weights.validation * 0.5)
    : 0;

  const knownRatio = deps.summary.totalPackages === 0 ? 0.5 : deps.summary.verifiedCompatible / deps.summary.totalPackages;
  const safeFindingsRatio = findings.length === 0 ? (validationStatus === 'passed' ? 1 : 0.6) : findings.filter((f) => f.confidence === 'SAFE').length / findings.length;
  const evidenceScore = Math.round(weights.evidenceQuality * ((knownRatio + safeFindingsRatio) / 2));

  const breakdown: ScoreFactorBreakdown[] = [
    { factor: 'runtimeCompatibility', maxPoints: weights.runtimeCompatibility, earnedPoints: runtimeScore, summary: `${critApi} critical, ${highApi} high/medium API issues` },
    { factor: 'dependencyCompatibility', maxPoints: weights.dependencyCompatibility, earnedPoints: depScore, summary: `${incompatDeps} incompatible, ${unknownDeps} unknown` },
    { factor: 'nativeModules', maxPoints: weights.nativeModules, earnedPoints: nativeScore, summary: `${v8Native} V8/NAN ABI, ${deps.summary.nativeModules} total native` },
    { factor: 'configuration', maxPoints: weights.configuration, earnedPoints: cfgScore, summary: `${cfgIssues} config/version conflict findings` },
    { factor: 'migrationCoverage', maxPoints: weights.migrationCoverage, earnedPoints: migrationCoverageScore, summary: `${Math.round(fixableRatio * 100)}% findings have automated recipes` },
    { factor: 'manualRemediation', maxPoints: weights.manualRemediation, earnedPoints: manualScore, summary: `${manualCount} manual developer actions` },
    { factor: 'validation', maxPoints: weights.validation, earnedPoints: validationScore, summary: `Runtime validation status: ${validationStatus}` },
    { factor: 'evidenceQuality', maxPoints: weights.evidenceQuality, earnedPoints: evidenceScore, summary: `${Math.round(knownRatio * 100)}% deps with verified compat evidence` },
  ];

  const rawTotal = breakdown.reduce((s, b) => s + b.earnedPoints, 0);
  const maxTotal = breakdown.reduce((s, b) => s + b.maxPoints, 0);
  const normalized = maxTotal > 0 ? Math.round((rawTotal / maxTotal) * 100) : 0;
  // Never award 100/100 when validation has not passed!
  const readinessScore = validationStatus === 'passed' ? normalized : Math.min(90, normalized);

  const completenessSignals = [
    deps.summary.totalPackages === 0 ? 0.8 : Math.max(0.2, 1 - unknownDeps / Math.max(1, deps.summary.totalPackages) * 0.5),
    validationStatus === 'passed' || validationStatus === 'failed' ? 1 : validationStatus === 'partially-passed' ? 0.7 : 0.6,
  ];
  const analysisCompletenessPct = Math.round((completenessSignals.reduce((a, b) => a + b, 0) / completenessSignals.length) * 100);
  const evidenceConfidence: ReadinessScoreReport['evidenceConfidence'] =
    analysisCompletenessPct >= 85 && unknownDeps === 0 ? 'High'
    : analysisCompletenessPct >= 60 ? 'Medium'
    : 'Low';

  return {
    modelVersion: weights.version,
    readinessScore,
    analysisCompletenessPct,
    evidenceConfidence,
    validationStatus,
    breakdown,
    whatIfResolving(findingId: string) {
      const remaining = findings.filter((f) => f.findingId !== findingId);
      const projected = scoreMigrationReadiness(remaining, deps, validation, weights).readinessScore;
      return { findingId, projectedScore: projected, delta: projected - readinessScore };
    },
  };
}

export function evaluateCiPolicyGates(
  findings: UnifiedFinding[],
  deps: EcosystemDependencyReport,
  scoring: ReadinessScoreReport,
  policy: CiPolicyConfig = {},
): CiPolicyGateResult {
  const maxCrit = policy.maxCriticalFindings ?? 0;
  const maxHighDeps = policy.maxHighRiskDeps ?? 0;
  const minComp = policy.minCompletenessPct ?? 50;
  const reqVal = policy.requireValidationPass ?? false;

  const critCount = findings.filter((f) => f.severity === 'critical').length;
  const highDeps = deps.summary.incompatible;

  const gates = [
    {
      name: 'critical-findings',
      passed: critCount <= maxCrit,
      detail: `${critCount} critical findings (max allowed: ${maxCrit})`,
    },
    {
      name: 'high-risk-dependencies',
      passed: highDeps <= maxHighDeps,
      detail: `${highDeps} incompatible dependencies (max allowed: ${maxHighDeps})`,
    },
    {
      name: 'analysis-completeness',
      passed: scoring.analysisCompletenessPct >= minComp,
      detail: `Completeness ${scoring.analysisCompletenessPct}% (min required: ${minComp}%)`,
    },
    {
      name: 'target-runtime-validation',
      passed: !reqVal || scoring.validationStatus === 'passed',
      detail: reqVal ? `Validation status is ${scoring.validationStatus} (required: passed)` : `Validation optional (${scoring.validationStatus})`,
    },
  ];

  const passed = gates.every((g) => g.passed);
  return { passed, exitCode: passed ? 0 : 1, gates };
}

export async function buildEnterpriseMigrationReport(
  projectDir: string,
  opts: {
    fromMajor?: number;
    targetMajor?: number;
    typeAware?: boolean;
    validationReport?: ValidationPipelineV2Report | null;
    policy?: CiPolicyConfig;
    weights?: ScoringWeights;
    compatReport?: CompatibilityReportV2;
    depsReport?: EcosystemDependencyReport;
    registryProvider?: RegistryMetadataProvider;
  } = {},
): Promise<EnterpriseMigrationReport> {
  const absDir = path.resolve(projectDir);
  const fromMajor = opts.fromMajor ?? 18;
  const targetMajor = opts.targetMajor ?? 24;
  const generatedAt = new Date().toISOString();

  const compat = opts.compatReport ?? await analyzeCompatibilityV2(absDir, {
    fromMajor,
    targetMajor,
    typeAware: opts.typeAware,
  });
  const deps = opts.depsReport ?? await analyzeEcosystemDependencies(absDir, {
    fromMajor: compat.currentNode,
    targetMajor: compat.targetNode,
    ...(opts.registryProvider ? { registryProvider: opts.registryProvider } : {}),
  });
  const validation = opts.validationReport ?? null;
  const validationStatus: ValidationOutcome | 'not-run' = validation ? validation.overallOutcome : 'not-run';

  // Deduplicate & merge evidence across compat findings
  const byKey = new Map<string, UnifiedFinding>();
  for (const f of compat.findings) {
    const sev = mapSeverity(f.severity);
    const cert = mapCertainty(sev, f.confidence);
    const remClass = classifyRemediation(f.autoFixAvailable, sev, f.confidence);
    const key = `${f.ruleId}|${f.file}|${f.line}|${f.column}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.evidenceSources.includes(f.evidenceSource)) {
        existing.evidenceSources.push(f.evidenceSource);
      }
      continue;
    }

    const method: UnifiedFinding['detectionMethod'] =
      f.domain === 'dependency' ? 'dependency'
      : f.domain === 'native' ? 'native'
      : f.domain === 'runtime' || f.domain === 'container' ? 'config'
      : f.ruleId.startsWith('NX-AST-') ? 'ast'
      : 'semantic';

    const docUrls = f.evidenceSource.startsWith('https://') ? [f.evidenceSource] : [];
    const findingId = 'NXU-' + createHash('sha256').update(key).digest('hex').slice(0, 12);

    const explanation: FindingExplanation = {
      whatDetected: redactSecrets(f.detected),
      whereDetected: `${f.file}:${f.line}:${f.column}`,
      whyItMatters: redactSecrets(f.explanation),
      potentialImpact: f.domain === 'native' ? 'Native addon compilation or ABI load failure on target Node.' : 'Runtime throw, removed API error, or behavioral change in target Node.',
      recommendedSolution: redactSecrets(f.recommendation),
      autoFixClassification: remClass,
      howToVerify: f.autoFixAvailable ? 'Run nexus run --check, typecheck, unit tests, and runtime-validate.' : 'Run unit tests and isolated runtime-validate on target Node.',
    };

    byKey.set(key, {
      findingId,
      ruleId: f.ruleId,
      category: f.domain,
      title: redactSecrets(f.detected),
      description: redactSecrets(f.explanation),
      sourceMajor: compat.currentNode,
      targetMajor: f.targetNode,
      file: f.file,
      line: f.line,
      column: f.column,
      detectionMethod: method,
      severity: sev,
      confidence: f.confidence,
      certainty: cert,
      evidenceSources: [redactSecrets(f.evidenceSource)],
      runtimeImpact: explanation.potentialImpact,
      remediation: redactSecrets(f.recommendation),
      recipeIds: f.recipeIds,
      remediationClass: remClass,
      validationStatus,
      documentationUrls: docUrls,
      explanation,
      risk: buildRisk(sev, f.confidence, f.domain, f.autoFixAvailable, f.file),
      analyzedAt: generatedAt,
    });
  }

  const findings = [...byKey.values()].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId),
  );

  const scoring = scoreMigrationReadiness(findings, deps, validation, opts.weights);
  const policyResult = evaluateCiPolicyGates(findings, deps, scoring, opts.policy);

  const bySeverity: Record<UnifiedSeverity, number> = {
    critical: 0, high: 0, medium: 0, low: 0, informational: 0, unknown: 0,
  };
  const byCertainty: Record<CertaintyLevel, number> = {
    'confirmed-incompatibility': 0, 'probable-incompatibility': 0, 'potential-concern': 0, informational: 0, unknown: 0,
  };
  for (const f of findings) {
    bySeverity[f.severity]++;
    byCertainty[f.certainty]++;
  }

  const criticalUnresolved = bySeverity.critical;
  const highRiskDeps = deps.summary.incompatible;
  const autoFixesAvailable = findings.filter((f) => f.recipeIds.length > 0).length;
  const manualActionsRequired = findings.filter((f) => f.remediationClass === 'developer-intervention-required').length;

  const mapValidationOutcome = (s: ValidationOutcome): CheckOutcome => {
    if (s === 'passed') return 'passed';
    if (s === 'skipped' || s === 'inconclusive') return 'not-run';
    return 'failed';
  };
  const mandatoryChecks: MandatoryCheckRecord[] = validation
    ? (validation.stages.filter((s) => s.required).length > 0
      ? validation.stages.filter((s) => s.required).map((s) => ({ name: s.stage, status: mapValidationOutcome(s.status) }))
      : [{ name: 'runtime-validation', status: mapValidationOutcome(validation.overallOutcome) }])
    : [{ name: 'runtime-validation', status: 'not-run' }];

  const migrationStatus = evaluateMigrationStatus({
    criticalUnresolved,
    nonCriticalOpen: Math.max(0, findings.length - criticalUnresolved),
    mandatoryChecks,
  });
  const evidenceRecommendations = findings.map(toEightFieldEvidence);
  const notEvaluated = {
    packages: deps.packages.filter((p) => p.targetNodeCompat === 'unknown').map((p) => p.name),
    checks: mandatoryChecks.filter((c) => c.status === 'not-run').map((c) => c.name),
  };

  return {
    schema: 1,
    nexusVersion: NEXUS_VERSION,
    generatedAt,
    projectDir: absDir,
    fromMajor: compat.currentNode,
    targetMajor: compat.targetNode,
    findings,
    scoring,
    policyResult,
    executiveSummary: {
      projectDir: absDir,
      currentNode: compat.currentNode,
      targetNode: compat.targetNode,
      readinessScore: scoring.readinessScore,
      analysisCompletenessPct: scoring.analysisCompletenessPct,
      evidenceConfidence: scoring.evidenceConfidence,
      validationStatus,
      criticalUnresolved,
      highRiskDeps,
      autoFixesAvailable,
      manualActionsRequired,
      keyBlockers: findings.filter((f) => f.severity === 'critical').slice(0, 5).map((f) => `${f.ruleId} at ${f.file}:${f.line}`),
      nextSteps: [
        ...(autoFixesAvailable > 0 ? [`Apply ${autoFixesAvailable} automated SAFE recipe(s) via nexus run --write`] : []),
        ...(highRiskDeps > 0 ? [`Upgrade ${highRiskDeps} incompatible dependencies via nexus deps-ecosystem`] : []),
        'Verify target runtime behavior via nexus runtime-validate',
      ],
    },
    engineeringReport: {
      totalFindings: findings.length,
      bySeverity,
      byCertainty,
      manualRemediationSteps: findings
        .filter((f) => f.remediationClass === 'developer-intervention-required')
        .map((f) => ({ findingId: f.findingId, file: f.file, line: f.line, action: f.remediation })),
    },
    fileLevelReport: findings.map((f) => ({
      file: f.file,
      line: f.line,
      ruleId: f.ruleId,
      severity: f.severity,
      confidence: f.confidence,
      explanation: f.explanation.whyItMatters,
      suggestedFix: f.remediation,
      recipeIds: f.recipeIds,
      validationStatus: f.validationStatus,
    })),
    dependencyReport: deps.packages,
    migrationExecutionReport: {
      sourceMajor: compat.currentNode,
      targetMajor: compat.targetNode,
      validationStages: validation?.stages ?? [],
      rollbackManifestPath: validation?.rollbackManifestPath ?? null,
    },
    runtimeValidationMatrix: [
      {
        runtime: compat.targetNode,
        status: validationStatus,
        notes: validation ? `Validated in ${validation.durationMs}ms` : 'Runtime validation not executed',
      },
    ],
    migrationStatus,
    evidenceRecommendations,
    notEvaluated,
  };
}

export type EnterpriseReportFormat = 'json' | 'md' | 'html' | 'csv' | 'sarif';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeCsv(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

export function renderEnterpriseReport(report: EnterpriseMigrationReport, format: EnterpriseReportFormat): string {
  if (format === 'json') {
    return JSON.stringify(report, null, 2) + '\n';
  }
  if (format === 'md') {
    const lines = [
      `# NEXUS Migration Intelligence Report (Node ${report.fromMajor} -> ${report.targetMajor})`,
      '',
      `- **Readiness Score:** ${report.scoring.readinessScore}/100`,
      `- **Analysis Completeness:** ${report.scoring.analysisCompletenessPct}%`,
      `- **Evidence Confidence:** ${report.scoring.evidenceConfidence}`,
      `- **Validation Status:** ${report.scoring.validationStatus}`,
      `- **Migration Status:** ${report.migrationStatus.status} (${report.migrationStatus.reasons.join(' ')})`,
      `- **CI Policy Gate:** ${report.policyResult.passed ? 'PASSED' : 'FAILED'}`,
      '',
      '## Not Evaluated',
      `- **Packages (${report.notEvaluated.packages.length}):** ${report.notEvaluated.packages.slice(0, 20).join(', ') || 'none'}${report.notEvaluated.packages.length > 20 ? ` (+${report.notEvaluated.packages.length - 20} more)` : ''}`,
      `- **Checks (${report.notEvaluated.checks.length}):** ${report.notEvaluated.checks.join(', ') || 'none'}`,
      '',
      '## Findings',
      '| Finding ID | Rule | File | Line | Severity | Confidence | Auto-Fix |',
      '|---|---|---|---|---|---|---|',
      ...report.findings.map((f) => `| ${f.findingId} | ${f.ruleId} | ${f.file} | ${f.line} | ${f.severity} | ${f.confidence} | ${f.recipeIds.join(', ') || 'manual'} |`),
    ];
    return lines.join('\n') + '\n';
  }
  if (format === 'csv') {
    const header = 'findingId,ruleId,file,line,column,severity,confidence,certainty,remediationClass,remediation';
    const rows = report.findings.map((f) =>
      [f.findingId, f.ruleId, f.file, String(f.line), String(f.column), f.severity, f.confidence, f.certainty, f.remediationClass, f.remediation].map(escapeCsv).join(','),
    );
    return [header, ...rows].join('\n') + '\n';
  }
  if (format === 'sarif') {
    const sarif = {
      version: '2.1.0',
      $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
      runs: [{
        tool: { driver: { name: 'NEXUS', version: report.nexusVersion } },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: f.severity === 'critical' || f.severity === 'high' ? 'error' : f.severity === 'medium' ? 'warning' : 'note',
          message: { text: `${f.title}: ${f.explanation.whyItMatters}` },
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: f.file },
              region: { startLine: Math.max(1, f.line), startColumn: Math.max(1, f.column) },
            },
          }],
        })),
      }],
    };
    return JSON.stringify(sarif, null, 2) + '\n';
  }
  // html
  const rows = report.findings
    .map((f) => `<tr><td>${escapeHtml(f.findingId)}</td><td>${escapeHtml(f.ruleId)}</td><td>${escapeHtml(f.file)}:${f.line}</td><td>${escapeHtml(f.severity)}</td><td>${escapeHtml(f.confidence)}</td><td>${escapeHtml(f.remediation)}</td></tr>`)
    .join('\n');
  return [
    '<!doctype html><html><head><meta charset="utf-8"><title>NEXUS Intelligence Report</title>',
    '<style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:8px;text-align:left}</style></head><body>',
    `<h1>NEXUS Migration Report (Node ${report.fromMajor} &rarr; ${report.targetMajor})</h1>`,
    `<p><strong>Readiness:</strong> ${report.scoring.readinessScore}/100 | <strong>Completeness:</strong> ${report.scoring.analysisCompletenessPct}% | <strong>Confidence:</strong> ${report.scoring.evidenceConfidence} | <strong>Validation:</strong> ${escapeHtml(String(report.scoring.validationStatus))} | <strong>Migration Status:</strong> ${escapeHtml(report.migrationStatus.status)}</p>`,
    `<p><strong>Not Evaluated:</strong> ${report.notEvaluated.packages.length} package(s), ${report.notEvaluated.checks.length} check(s)</p>`,
    '<table><thead><tr><th>ID</th><th>Rule</th><th>Location</th><th>Severity</th><th>Confidence</th><th>Remediation</th></tr></thead><tbody>',
    rows,
    '</tbody></table></body></html>\n',
  ].join('\n');
}
