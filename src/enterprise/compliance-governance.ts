/**
 * Enterprise Migration Governance, Policy Management & Compliance Engine (Task 14).
 *
 * Integrates with:
 *  - `EnterpriseMigrationReport` (Task 8)
 *  - `assertAuthorized` / `EnterpriseRole` (`src/control-plane/rbac.ts`)
 *  - `redactSecrets` (`src/core/egress.ts`)
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertAuthorized, type ControlPlaneAction, type EnterpriseRole } from '../control-plane/rbac.js';
import { redactSecrets } from '../core/egress.js';
import type { EnterpriseMigrationReport } from '../reporting/intelligence-report.js';

export type GovernanceCategory =
  | 'runtime'
  | 'dependency'
  | 'security'
  | 'migration'
  | 'transformation'
  | 'validation'
  | 'reporting'
  | 'cicd';

export type GovernanceEnforcementMode = 'Enforce' | 'Warn' | 'Informational' | 'Disabled';
export type GovernanceScopeLevel = 'organization' | 'business-unit' | 'team' | 'repository' | 'application' | 'environment';
export type GovernanceSeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational';

const SCOPE_PRECEDENCE: Record<GovernanceScopeLevel, number> = {
  organization: 1,
  'business-unit': 2,
  team: 3,
  repository: 4,
  application: 5,
  environment: 6,
};

export interface GovernancePolicyConditions {
  approvedNodeMajors?: number[];
  disallowedNodeMajors?: number[];
  minimumNodeMajor?: number;
  preferredTargetMajor?: number;
  approvedMigrationPaths?: string[];
  packageAllowlist?: string[];
  packageDenylist?: string[];
  maxHighRiskDeps?: number;
  maxCriticalFindings?: number;
  requireValidationPass?: boolean;
  requireApprovalForHighRisk?: boolean;
}

export interface GovernancePolicy {
  policyId: string;
  name: string;
  description: string;
  category: GovernanceCategory;
  version: string;
  scope: GovernanceScopeLevel;
  scopeTarget?: string;
  conditions: GovernancePolicyConditions;
  severity: GovernanceSeverity;
  enforcementMode: GovernanceEnforcementMode;
  effectiveDate: string;
  owner: string;
  mandatorySecurity?: boolean;
}

export interface PolicyConflict {
  policyId: string;
  broaderScope: GovernanceScopeLevel;
  narrowerScope: GovernanceScopeLevel;
  reason: string;
  resolution: string;
}

export interface PolicyException {
  exceptionId: string;
  policyId: string;
  targetRepoOrApp: string;
  reason: string;
  riskJustification: string;
  approver: string;
  createdAt: string;
  expiresAt: string;
  reviewStatus: 'approved' | 'pending' | 'revoked';
}

export interface GovernanceViolation {
  policyId: string;
  policyVersion: string;
  category: GovernanceCategory;
  findingId: string;
  affectedTarget: string;
  actualValue: string;
  expectedValue: string;
  severity: GovernanceSeverity;
  explanation: string;
  remediation: string;
  exceptionStatus: 'none' | 'waived' | 'expired' | 'disallowed-mandatory-security';
  enforcementResult: 'blocked' | 'warned' | 'informational' | 'waived';
}

export type CiComplianceOutcome =
  | 'Pass'
  | 'Pass with warnings'
  | 'Blocked by policy'
  | 'Failed validation'
  | 'Evaluation error';

export interface GovernanceAuditRecord {
  auditId: string;
  timestamp: string;
  actor: string;
  action: 'policy-created' | 'policy-updated' | 'policy-evaluated' | 'exception-created' | 'exception-expired' | 'approval-recorded';
  targetId: string;
  previousValue?: string;
  newValue?: string;
  reason: string;
  migrationId?: string;
}

export interface GovernanceComplianceReport {
  schema: 1;
  evaluatedAt: string;
  projectDir: string;
  passed: boolean;
  ciOutcome: CiComplianceOutcome;
  exitCode: 0 | 1;
  effectivePolicies: GovernancePolicy[];
  conflicts: PolicyConflict[];
  violations: GovernanceViolation[];
  expiredWaivers: PolicyException[];
  auditRecords: GovernanceAuditRecord[];
}

export function authorizeGovernanceAction(role: EnterpriseRole, action: ControlPlaneAction): void {
  assertAuthorized(role, action);
}

export function resolveEffectivePolicies(policies: GovernancePolicy[]): {
  effective: GovernancePolicy[];
  conflicts: PolicyConflict[];
} {
  const byId = new Map<string, GovernancePolicy>();
  const conflicts: PolicyConflict[] = [];
  const sorted = [...policies].sort((a, b) => SCOPE_PRECEDENCE[a.scope] - SCOPE_PRECEDENCE[b.scope]);

  for (const candidate of sorted) {
    const existing = byId.get(candidate.policyId);
    if (!existing) {
      byId.set(candidate.policyId, candidate);
      continue;
    }

    // Never silently weaken a mandatory security policy
    if (existing.mandatorySecurity && existing.enforcementMode === 'Enforce' && candidate.enforcementMode !== 'Enforce') {
      conflicts.push({
        policyId: candidate.policyId,
        broaderScope: existing.scope,
        narrowerScope: candidate.scope,
        reason: `Attempted to weaken mandatory security policy from ${existing.enforcementMode} to ${candidate.enforcementMode}.`,
        resolution: `Retained ${existing.scope} enforcement (Enforce).`,
      });
      continue;
    }

    if (existing.enforcementMode !== candidate.enforcementMode) {
      conflicts.push({
        policyId: candidate.policyId,
        broaderScope: existing.scope,
        narrowerScope: candidate.scope,
        reason: `Mode changed from ${existing.enforcementMode} to ${candidate.enforcementMode}.`,
        resolution: `Applied narrower scope (${candidate.scope}).`,
      });
    }
    byId.set(candidate.policyId, candidate);
  }

  return { effective: [...byId.values()], conflicts };
}

export class GovernanceAuditLog {
  private readonly records: GovernanceAuditRecord[] = [];
  private readonly filePath?: string;

  constructor(filePath?: string) {
    this.filePath = filePath;
    if (filePath && existsSync(filePath)) {
      try {
        this.records.push(...(JSON.parse(readFileSync(filePath, 'utf8')) as GovernanceAuditRecord[]));
      } catch {
        // ignore corrupt file
      }
    }
  }

  append(input: Omit<GovernanceAuditRecord, 'auditId' | 'timestamp'>): GovernanceAuditRecord {
    const rec: GovernanceAuditRecord = {
      ...input,
      reason: redactSecrets(input.reason),
      auditId: 'AUD-' + createHash('sha256').update(`${input.actor}|${input.action}|${input.targetId}|${this.records.length}`).digest('hex').slice(0, 12),
      timestamp: new Date().toISOString(),
    };
    this.records.push(rec);
    if (this.filePath) {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      writeFileSync(this.filePath, JSON.stringify(this.records, null, 2) + '\n');
    }
    return rec;
  }

  getRecords(): readonly GovernanceAuditRecord[] {
    return this.records;
  }
}

export function evaluateGovernanceCompliance(input: {
  report: EnterpriseMigrationReport;
  policies: GovernancePolicy[];
  exceptions?: PolicyException[];
  actor?: string;
  nowMs?: number;
  auditLog?: GovernanceAuditLog;
}): GovernanceComplianceReport {
  const nowMs = input.nowMs ?? Date.now();
  const { effective, conflicts } = resolveEffectivePolicies(input.policies);
  const exceptions = input.exceptions ?? [];
  const violations: GovernanceViolation[] = [];
  const expiredWaivers: PolicyException[] = [];

  const findWaiver = (policy: GovernancePolicy): GovernanceViolation['exceptionStatus'] => {
    const match = exceptions.find(
      (e) =>
        e.policyId === policy.policyId &&
        e.reviewStatus === 'approved' &&
        (e.targetRepoOrApp === '*' || path.resolve(input.report.projectDir).endsWith(e.targetRepoOrApp) || e.targetRepoOrApp === input.report.projectDir),
    );
    if (!match) return 'none';
    if (policy.mandatorySecurity) return 'disallowed-mandatory-security';
    if (new Date(match.expiresAt).getTime() <= nowMs) {
      if (!expiredWaivers.includes(match)) expiredWaivers.push(match);
      return 'expired';
    }
    return 'waived';
  };

  const pushViolation = (
    policy: GovernancePolicy,
    findingId: string,
    affectedTarget: string,
    actualValue: string,
    expectedValue: string,
    explanation: string,
    remediation: string,
  ): void => {
    if (policy.enforcementMode === 'Disabled') return;
    const exceptionStatus = findWaiver(policy);
    const enforcementResult: GovernanceViolation['enforcementResult'] =
      exceptionStatus === 'waived'
        ? 'waived'
        : policy.enforcementMode === 'Enforce'
          ? 'blocked'
          : policy.enforcementMode === 'Warn'
            ? 'warned'
            : 'informational';

    violations.push({
      policyId: policy.policyId,
      policyVersion: policy.version,
      category: policy.category,
      findingId,
      affectedTarget,
      actualValue,
      expectedValue,
      severity: policy.severity,
      explanation,
      remediation,
      exceptionStatus,
      enforcementResult,
    });
  };

  for (const pol of effective) {
    if (pol.enforcementMode === 'Disabled') continue;
    const c = pol.conditions;

    if (c.minimumNodeMajor !== undefined && input.report.targetMajor < c.minimumNodeMajor) {
      pushViolation(
        pol,
        'GOV-RUNTIME-MIN',
        'targetMajor',
        String(input.report.targetMajor),
        `>=${c.minimumNodeMajor}`,
        `Target Node.js ${input.report.targetMajor} is below organization minimum ${c.minimumNodeMajor}.`,
        `Upgrade target runtime to Node.js ${c.minimumNodeMajor} or higher.`,
      );
    }
    if (c.disallowedNodeMajors?.includes(input.report.fromMajor)) {
      pushViolation(
        pol,
        'GOV-RUNTIME-DISALLOWED',
        'fromMajor',
        String(input.report.fromMajor),
        `not in [${c.disallowedNodeMajors.join(', ')}]`,
        `Source Node.js ${input.report.fromMajor} is disallowed by runtime governance.`,
        `Migrate off Node.js ${input.report.fromMajor} immediately.`,
      );
    }
    if (c.approvedMigrationPaths && !c.approvedMigrationPaths.includes(`${input.report.fromMajor}->${input.report.targetMajor}`)) {
      pushViolation(
        pol,
        'GOV-RUNTIME-PATH',
        'migrationPath',
        `${input.report.fromMajor}->${input.report.targetMajor}`,
        c.approvedMigrationPaths.join(' | '),
        `Migration path ${input.report.fromMajor}->${input.report.targetMajor} is not in approved paths.`,
        `Follow an approved migration path: ${c.approvedMigrationPaths.join(', ')}.`,
      );
    }
    if (c.packageDenylist) {
      for (const pkg of input.report.dependencyReport) {
        if (c.packageDenylist.includes(pkg.name)) {
          pushViolation(
            pol,
            `GOV-DEP-DENY-${pkg.name}`,
            pkg.name,
            pkg.installedVersion ?? 'declared',
            'not-present',
            `Package ${pkg.name} is on the organization denylist.`,
            `Remove or replace ${pkg.name} with an approved alternative.`,
          );
        }
      }
    }
    if (c.maxHighRiskDeps !== undefined && input.report.executiveSummary.highRiskDeps > c.maxHighRiskDeps) {
      pushViolation(
        pol,
        'GOV-DEP-HIGHRISK',
        'dependencies',
        String(input.report.executiveSummary.highRiskDeps),
        `<=${c.maxHighRiskDeps}`,
        `High-risk dependency count (${input.report.executiveSummary.highRiskDeps}) exceeds threshold ${c.maxHighRiskDeps}.`,
        'Upgrade or replace incompatible dependencies before release.',
      );
    }
    if (c.maxCriticalFindings !== undefined && input.report.executiveSummary.criticalUnresolved > c.maxCriticalFindings) {
      pushViolation(
        pol,
        'GOV-MIG-CRITICAL',
        'findings',
        String(input.report.executiveSummary.criticalUnresolved),
        `<=${c.maxCriticalFindings}`,
        `Critical unresolved findings (${input.report.executiveSummary.criticalUnresolved}) exceed limit ${c.maxCriticalFindings}.`,
        'Resolve or remediate all critical findings.',
      );
    }
    if (c.requireValidationPass && input.report.scoring.validationStatus !== 'passed') {
      pushViolation(
        pol,
        'GOV-VAL-REQUIRED',
        'validationStatus',
        input.report.scoring.validationStatus,
        'passed',
        `Mandatory runtime validation status is '${input.report.scoring.validationStatus}', not 'passed'.`,
        'Execute isolated runtime validation and ensure all required stages pass.',
      );
    }
  }

  const blocked = violations.some((v) => v.enforcementResult === 'blocked');
  const valFailed = violations.some((v) => v.enforcementResult === 'blocked' && v.category === 'validation');
  const warned = violations.some((v) => v.enforcementResult === 'warned');
  const ciOutcome: CiComplianceOutcome = valFailed
    ? 'Failed validation'
    : blocked
      ? 'Blocked by policy'
      : warned
        ? 'Pass with warnings'
        : 'Pass';

  const auditLog = input.auditLog ?? new GovernanceAuditLog();
  auditLog.append({
    actor: input.actor ?? 'nexus-governance-engine',
    action: 'policy-evaluated',
    targetId: path.basename(input.report.projectDir),
    newValue: ciOutcome,
    reason: `Evaluated ${effective.length} policies (${violations.length} violations).`,
  });

  return {
    schema: 1,
    evaluatedAt: new Date(nowMs).toISOString(),
    projectDir: input.report.projectDir,
    passed: !blocked,
    ciOutcome,
    exitCode: blocked ? 1 : 0,
    effectivePolicies: effective,
    conflicts,
    violations,
    expiredWaivers,
    auditRecords: [...auditLog.getRecords()],
  };
}
