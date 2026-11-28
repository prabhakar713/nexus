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
