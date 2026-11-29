/**
 * Migration Risk Engine & Configurable Quality Gates (Prompt 6 Sections 9 & 10).
 *
 * Computes evidence-backed migration risk levels (Low | Moderate | High | Critical)
 * and evaluates mandatory quality gates with explicit audited waivers.
 */

export type MigrationRiskLevel = 'Low' | 'Moderate' | 'High' | 'Critical';

export interface RiskInput {
  criticalFindings: number;
  highFindings: number;
  changedFiles: number;
  v8AbiNativeModules: number;
  bankingDomainsCount: number;
  peerConflicts: number;
  validationFailed?: boolean;
}

export interface MigrationRiskReport {
  schema: 1;
  level: MigrationRiskLevel;
  score: number;
  factors: Array<{ name: string; count: number; weight: number; points: number }>;
  requiresApproval: boolean;
}

export function evaluateMigrationRisk(input: RiskInput): MigrationRiskReport {
  const factors = [
    { name: 'criticalFindings', count: input.criticalFindings, weight: 25, points: input.criticalFindings * 25 },
    { name: 'highFindings', count: input.highFindings, weight: 8, points: input.highFindings * 8 },
    { name: 'v8AbiNativeModules', count: input.v8AbiNativeModules, weight: 15, points: input.v8AbiNativeModules * 15 },
    { name: 'bankingDomainsCount', count: input.bankingDomainsCount, weight: 10, points: input.bankingDomainsCount * 10 },
    { name: 'peerConflicts', count: input.peerConflicts, weight: 12, points: input.peerConflicts * 12 },
    { name: 'changedFiles', count: input.changedFiles, weight: 1, points: Math.min(input.changedFiles, 20) },
    { name: 'validationFailed', count: input.validationFailed ? 1 : 0, weight: 40, points: input.validationFailed ? 40 : 0 },
  ];

  const score = factors.reduce((s, f) => s + f.points, 0);
  const level: MigrationRiskLevel =
    input.criticalFindings > 0 || input.validationFailed || score >= 75 ? 'Critical'
    : score >= 35 ? 'High'
    : score >= 15 ? 'Moderate'
    : 'Low';

  return {
    schema: 1,
    level,
    score,
    factors,
    requiresApproval: level === 'High' || level === 'Critical',
  };
}

export interface QualityGateInput {
  criticalFindings: number;
  peerConflicts: number;
  unapprovedBankingDomains: number;
  validationPassed?: boolean;
}

export interface GateWaiver {
  gate: string;
  reason: string;
}

export interface QualityGateResult {
  schema: 1;
  passed: boolean;
  gates: Array<{
    gate: string;
    status: 'passed' | 'failed' | 'waived';
    detail: string;
    waiverReason?: string;
  }>;
}

export function evaluateQualityGates(input: QualityGateInput, waivers: GateWaiver[] = []): QualityGateResult {
  const waiverMap = new Map(waivers.map((w) => [w.gate, w.reason]));

  const rawChecks: Array<{ gate: string; ok: boolean; detail: string }> = [
    {
      gate: 'no-critical-compat',
      ok: input.criticalFindings === 0,
      detail: input.criticalFindings === 0 ? '0 critical compatibility findings' : `${input.criticalFindings} critical finding(s) unresolved`,
    },
    {
      gate: 'no-peer-conflicts',
      ok: input.peerConflicts === 0,
      detail: input.peerConflicts === 0 ? '0 peer dependency conflicts' : `${input.peerConflicts} peer conflict(s) detected`,
    },
    {
      gate: 'banking-approvals',
      ok: input.unapprovedBankingDomains === 0,
      detail: input.unapprovedBankingDomains === 0 ? 'No unapproved banking-sensitive integrations' : `${input.unapprovedBankingDomains} banking domain(s) require approval`,
    },
    {
      gate: 'validation-passed',
      ok: input.validationPassed !== false,
      detail: input.validationPassed === false ? 'Validation stage failed' : 'Validation not failed',
    },
  ];

  const gates = rawChecks.map((c) => {
    if (c.ok) return { gate: c.gate, status: 'passed' as const, detail: c.detail };
    const waiverReason = waiverMap.get(c.gate);
    if (waiverReason) {
      return { gate: c.gate, status: 'waived' as const, detail: c.detail, waiverReason };
    }
    return { gate: c.gate, status: 'failed' as const, detail: c.detail };
  });

  return {
    schema: 1,
    passed: gates.every((g) => g.status === 'passed' || g.status === 'waived'),
    gates,
  };
}

// ---------------------------------------------------------------------------
// Phase 6: Enterprise Risk Classification (LOW | MEDIUM | HIGH | CRITICAL)
// ---------------------------------------------------------------------------

export type EnterpriseRiskTier = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface EnterpriseRiskExplanationInput {
  fromMajor: number;
  toMajor: number;
  affectedFiles: string[];
  affectedDependencies: string[];
  securityFindings: number;
  breakingChangesCount: number;
  bankingDomainsCount: number;
  nativeModulesCount: number;
  hasManualInterventions: boolean;
}

export interface EnterpriseRiskClassification {
  schema: 1;
  tier: EnterpriseRiskTier;
  whyRequired: string;
  affectedFilesAndDeps: { files: string[]; dependencies: string[] };
  whatCouldBreak: string[];
  requiredTests: string[];
  manualApprovalRequired: boolean;
  safetyDisclaimer: string;
}

export function classifyEnterpriseChangeRisk(
  input: EnterpriseRiskExplanationInput,
): EnterpriseRiskClassification {
  const whatCouldBreak: string[] = [];
  const requiredTests: string[] = ['Unit test suite', 'Syntax & TypeScript typecheck'];

  if (input.securityFindings > 0) {
    whatCouldBreak.push(`${input.securityFindings} security-sensitive TLS/auth/crypto pattern(s) may alter runtime security posture.`);
    requiredTests.push('Security & TLS/auth integration tests');
  }
  if (input.bankingDomainsCount > 0) {
    whatCouldBreak.push(`${input.bankingDomainsCount} banking integration domain(s) (auth/db/messaging/observability) require behavior verification.`);
    requiredTests.push('Banking domain smoke & transaction integrity tests');
  }
  if (input.nativeModulesCount > 0) {
    whatCouldBreak.push(`${input.nativeModulesCount} native C++/V8 addon(s) may fail ABI loading on Node ${input.toMajor}.`);
    requiredTests.push(`Native addon rebuild & load verification on Node ${input.toMajor}`);
  }
  if (input.breakingChangesCount > 0) {
    whatCouldBreak.push(`${input.breakingChangesCount} breaking API/dependency change(s) detected across Node ${input.fromMajor} -> ${input.toMajor}.`);
    requiredTests.push('End-to-end service startup & API contract tests');
  }
  if (whatCouldBreak.length === 0) {
    whatCouldBreak.push('Mechanical AST/config updates only; verify standard regression suite.');
  }

  const tier: EnterpriseRiskTier =
    input.securityFindings > 0 || input.bankingDomainsCount >= 2 ? 'CRITICAL'
    : input.breakingChangesCount > 0 || input.nativeModulesCount > 0 || input.bankingDomainsCount > 0 ? 'HIGH'
    : input.hasManualInterventions || input.affectedDependencies.length > 0 ? 'MEDIUM'
    : 'LOW';

  return {
    schema: 1,
    tier,
    whyRequired: `Upgrade Node.js runtime and dependencies from Node ${input.fromMajor} to Node ${input.toMajor} for LTS support and security compliance.`,
    affectedFilesAndDeps: {
      files: input.affectedFiles,
      dependencies: input.affectedDependencies,
    },
    whatCouldBreak,
    requiredTests,
    manualApprovalRequired: tier === 'HIGH' || tier === 'CRITICAL',
    safetyDisclaimer: 'Estimated risk is advisory based on static/dependency analysis and is not a guarantee of runtime safety.',
  };
}

export interface FactorizedRiskInput {
  fromMajor: number;
  toMajor: number;
  breakingApiCount: number;
  deprecatedApiCount: number;
  incompatibleDepsCount: number;
  nativeAddonsCount: number;
  securityFindingsCount: number;
  hasAuthOrDbIntegration: boolean;
  hasTests: boolean;
  historicalFailureCount?: number;
  affectedModules: string[];
}

export interface RiskFactorBreakdown {
  factor: string;
  points: number;
  maxPoints: number;
  explanation: string;
}

export interface FactorizedRiskReport {
  schema: 1;
  overallScore: number;
  riskCategory: MigrationRiskLevel;
  factors: RiskFactorBreakdown[];
  affectedModules: string[];
  criticalOperations: string[];
  recommendedSafeguards: string[];
  requiredApprovals: string[];
  manualInterventionRequired: boolean;
}

/**
 * Transparent, explainable factorized migration risk assessment (Phase 4).
 */
export function evaluateFactorizedMigrationRisk(input: FactorizedRiskInput): FactorizedRiskReport {
  const hopSpan = Math.max(1, Math.floor((input.toMajor - input.fromMajor) / 2));
  const factors: RiskFactorBreakdown[] = [
    {
      factor: 'node-hop-span',
      points: Math.min(15, hopSpan * 5),
      maxPoints: 15,
      explanation: `Upgrade spans ${input.toMajor - input.fromMajor} Node.js majors (${input.fromMajor} -> ${input.toMajor}).`,
    },
    {
      factor: 'breaking-and-deprecated-apis',
      points: Math.min(25, input.breakingApiCount * 8 + input.deprecatedApiCount * 2),
      maxPoints: 25,
      explanation: `${input.breakingApiCount} breaking and ${input.deprecatedApiCount} deprecated Node.js API site(s).`,
    },
    {
      factor: 'dependencies-and-native-abi',
      points: Math.min(25, input.incompatibleDepsCount * 6 + input.nativeAddonsCount * 8),
      maxPoints: 25,
      explanation: `${input.incompatibleDepsCount} incompatible dependency(ies) and ${input.nativeAddonsCount} native addon(s).`,
    },
    {
      factor: 'security-and-critical-integrations',
      points: Math.min(20, input.securityFindingsCount * 10 + (input.hasAuthOrDbIntegration ? 8 : 0)),
      maxPoints: 20,
      explanation: `${input.securityFindingsCount} security finding(s); auth/database integration=${input.hasAuthOrDbIntegration}.`,
    },
    {
      factor: 'test-coverage-and-history',
      points: Math.min(15, (input.hasTests ? 0 : 10) + (input.historicalFailureCount ?? 0) * 5),
      maxPoints: 15,
      explanation: `hasTests=${input.hasTests}, historicalFailures=${input.historicalFailureCount ?? 0}.`,
    },
  ];

  const overallScore = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
  const riskCategory: MigrationRiskLevel =
    overallScore >= 75 ? 'Critical'
    : overallScore >= 50 ? 'High'
    : overallScore >= 25 ? 'Moderate'
    : 'Low';

  const criticalOperations: string[] = [];
  if (input.breakingApiCount > 0) criticalOperations.push('Replace removed/breaking Node.js core APIs');
  if (input.nativeAddonsCount > 0) criticalOperations.push('Rebuild and ABI-verify native C++/V8 addons');
  if (input.securityFindingsCount > 0) criticalOperations.push('Remediate weak crypto / TLS bypass findings');

  const recommendedSafeguards = ['Run nexus preview before write', 'Capture SHA-256 rollback manifest'];
  if (!input.hasTests) recommendedSafeguards.push('Generate characterization tests via nexus test-gen');
  if (input.hasAuthOrDbIntegration) recommendedSafeguards.push('Verify baseline vs Node 24 behavior via nexus baseline check');

  const requiredApprovals: string[] = [];
  if (riskCategory === 'High' || riskCategory === 'Critical') requiredApprovals.push('approver');
  if (input.securityFindingsCount > 0) requiredApprovals.push('security-reviewer');

  return {
    schema: 1,
    overallScore,
    riskCategory,
    factors,
    affectedModules: input.affectedModules,
    criticalOperations,
    recommendedSafeguards,
    requiredApprovals,
    manualInterventionRequired: riskCategory === 'High' || riskCategory === 'Critical' || input.breakingApiCount > 0,
  };
}
