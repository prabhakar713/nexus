/**
 * Enterprise Migration Policy Engine (Phase 4).
 *
 * Supports organization, repository, and microservice scopes with declarative
 * policy rules, audit history, and pre-execution enforcement (`block`,
 * `require-approval`, `warn`).
 */

export type PolicyScope = 'organization' | 'repository' | 'microservice';
export type PolicySeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type PolicyEnforcement = 'block' | 'require-approval' | 'warn';

export interface PolicyCondition {
  prohibitedNodeMajors?: number[];
  prohibitedLicenses?: string[];
  requireTestsPassInProduction?: boolean;
  requireManualApprovalForBanking?: boolean;
  requireApprovalForHighRisk?: boolean;
  blockAutoProductionDeployWithoutAuth?: boolean;
  maxRiskScore?: number;
  restrictedPackages?: string[];
}

export interface PolicyAuditEntry {
  timestamp: string;
  actor: string;
  action: 'created' | 'updated' | 'evaluated';
  detail: string;
}

export interface PolicyRule {
  id: string;
  version: string;
  description: string;
  scope: PolicyScope;
  severity: PolicySeverity;
  enforcement: PolicyEnforcement;
  conditions: PolicyCondition;
  auditHistory: PolicyAuditEntry[];
}

export interface PolicyEvaluationContext {
  environment: 'development' | 'staging' | 'production';
  targetNodeMajor: number;
  isBankingService?: boolean;
  riskScore: number;
  highRiskChangesCount: number;
  testsPassed: boolean;
  detectedLicenses?: string[];
  detectedPackages?: string[];
  manualApprovalGranted?: boolean;
  productionDeployAuthorized?: boolean;
  autoDeployRequested?: boolean;
}

export interface PolicyViolation {
  ruleId: string;
  version: string;
  scope: PolicyScope;
  severity: PolicySeverity;
  enforcement: PolicyEnforcement;
  message: string;
}

export interface PolicyEvaluationReport {
  schema: 1;
  evaluatedAt: string;
  passed: boolean;
  blocked: boolean;
  requiresApproval: boolean;
  violations: PolicyViolation[];
  rulesEvaluated: number;
}

export const DEFAULT_ENTERPRISE_POLICY_RULES: PolicyRule[] = [
  {
    id: 'POL-001',
    version: '1.0.0',
    description: 'Production services must pass all mandatory tests.',
    scope: 'organization',
    severity: 'CRITICAL',
    enforcement: 'block',
    conditions: { requireTestsPassInProduction: true },
    auditHistory: [{ timestamp: '2026-11-29T00:00:00Z', actor: 'platform-admin', action: 'created', detail: 'Baseline policy' }],
  },
  {
    id: 'POL-002',
    version: '1.0.0',
    description: 'Critical banking services require explicit manual approval.',
    scope: 'organization',
    severity: 'CRITICAL',
    enforcement: 'require-approval',
    conditions: { requireManualApprovalForBanking: true },
    auditHistory: [{ timestamp: '2026-11-29T00:00:00Z', actor: 'security-reviewer', action: 'created', detail: 'Banking gate' }],
  },
  {
    id: 'POL-003',
    version: '1.0.0',
    description: 'Packages with prohibited licenses (e.g., GPL-3.0, AGPL-3.0) cannot be introduced.',
    scope: 'organization',
    severity: 'HIGH',
    enforcement: 'block',
    conditions: { prohibitedLicenses: ['GPL-3.0', 'AGPL-3.0', 'SSPL-1.0'] },
    auditHistory: [{ timestamp: '2026-11-29T00:00:00Z', actor: 'legal-compliance', action: 'created', detail: 'License gate' }],
  },
  {
    id: 'POL-004',
    version: '1.0.0',
    description: 'High-risk transformations require additional review.',
    scope: 'repository',
    severity: 'HIGH',
    enforcement: 'require-approval',
    conditions: { requireApprovalForHighRisk: true, maxRiskScore: 70 },
    auditHistory: [{ timestamp: '2026-11-29T00:00:00Z', actor: 'migration-admin', action: 'created', detail: 'Risk threshold' }],
  },
  {
    id: 'POL-005',
    version: '1.0.0',
    description: 'Production deployment must never be triggered automatically without authorization.',
    scope: 'microservice',
    severity: 'CRITICAL',
    enforcement: 'block',
    conditions: { blockAutoProductionDeployWithoutAuth: true },
    auditHistory: [{ timestamp: '2026-11-29T00:00:00Z', actor: 'platform-admin', action: 'created', detail: 'Deploy safety' }],
  },
];

export function evaluateMigrationPolicies(
  rules: PolicyRule[],
  ctx: PolicyEvaluationContext,
): PolicyEvaluationReport {
  const violations: PolicyViolation[] = [];
  const evaluatedAt = new Date().toISOString();

  for (const rule of rules) {
    const c = rule.conditions;
    const add = (message: string) => {
      violations.push({
        ruleId: rule.id,
        version: rule.version,
        scope: rule.scope,
        severity: rule.severity,
        enforcement: rule.enforcement,
        message,
      });
    };

    if (c.prohibitedNodeMajors?.includes(ctx.targetNodeMajor)) {
      add(`Target Node.js ${ctx.targetNodeMajor} is prohibited by policy ${rule.id}.`);
    }
    if (c.requireTestsPassInProduction && ctx.environment === 'production' && !ctx.testsPassed) {
      add('Mandatory tests failed or did not run for production service.');
    }
    if (c.requireManualApprovalForBanking && ctx.isBankingService && !ctx.manualApprovalGranted) {
      add('Critical banking service requires manual approval before execution.');
    }
    if (c.prohibitedLicenses && ctx.detectedLicenses) {
      const bad = ctx.detectedLicenses.filter((l) => c.prohibitedLicenses!.includes(l));
      if (bad.length > 0) add(`Prohibited license(s) detected: ${bad.join(', ')}.`);
    }
    if (c.restrictedPackages && ctx.detectedPackages) {
      const bad = ctx.detectedPackages.filter((p) => c.restrictedPackages!.includes(p));
      if (bad.length > 0) add(`Restricted package(s) detected: ${bad.join(', ')}.`);
    }
    if (c.requireApprovalForHighRisk && ctx.highRiskChangesCount > 0 && !ctx.manualApprovalGranted) {
      add(`${ctx.highRiskChangesCount} high-risk transformation(s) require approval.`);
    }
    if (c.maxRiskScore !== undefined && ctx.riskScore > c.maxRiskScore && !ctx.manualApprovalGranted) {
      add(`Risk score ${ctx.riskScore} exceeds threshold ${c.maxRiskScore}.`);
    }
    if (c.blockAutoProductionDeployWithoutAuth && ctx.environment === 'production' && ctx.autoDeployRequested && !ctx.productionDeployAuthorized) {
      add('Automatic production deployment is blocked without explicit authorization.');
    }
  }

  const blocked = violations.some((v) => v.enforcement === 'block');
  const requiresApproval = violations.some((v) => v.enforcement === 'require-approval');
  return {
    schema: 1,
    evaluatedAt,
    passed: !blocked && !requiresApproval,
    blocked,
    requiresApproval,
    violations,
    rulesEvaluated: rules.length,
  };
}
