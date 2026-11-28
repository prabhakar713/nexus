/**
 * Enterprise Approval, RBAC, Hierarchical Policy & Fleet Observability (Prompt 12 Sections 9, 10, 13).
 *
 * Enforces role-based authorization at the API/execution layer, merges policies
 * from Organization -> Business Unit -> App Group -> Repository without ever
 * weakening stricter security rules, and computes real-data fleet metrics.
 */

export type EnterpriseRole =
  | 'platform-admin'
  | 'migration-admin'
  | 'repo-owner'
  | 'app-team'
  | 'security-reviewer'
  | 'approver'
  | 'auditor';

export type ControlPlaneAction =
  | 'register-repo'
  | 'create-campaign'
  | 'run-campaign'
  | 'approve-high-risk'
  | 'open-pr'
  | 'rollback'
  | 'read-metrics';

const ACTION_ROLES: Record<ControlPlaneAction, EnterpriseRole[]> = {
  'register-repo': ['platform-admin', 'migration-admin', 'repo-owner'],
  'create-campaign': ['platform-admin', 'migration-admin'],
  'run-campaign': ['platform-admin', 'migration-admin'],
  'approve-high-risk': ['platform-admin', 'security-reviewer', 'approver'],
  'open-pr': ['platform-admin', 'migration-admin', 'repo-owner'],
  'rollback': ['platform-admin', 'migration-admin', 'repo-owner'],
  'read-metrics': ['platform-admin', 'migration-admin', 'repo-owner', 'app-team', 'security-reviewer', 'approver', 'auditor'],
};

export function assertAuthorized(role: EnterpriseRole, action: ControlPlaneAction): void {
  const allowed = ACTION_ROLES[action];
  if (!allowed.includes(role)) {
    throw new Error(`Unauthorized role "${role}" for action "${action}". Allowed: ${allowed.join(', ')}.`);
  }
}

export interface EnterprisePolicy {
  approvedTargets: number[];
  prohibitedRuntimes: number[];
  restrictedPackages: string[];
  maxConcurrency: number;
  requireApprovalForHighRisk: boolean;
  requireCleanGit: boolean;
}

export const DEFAULT_POLICY: EnterprisePolicy = {
  approvedTargets: [20, 22, 24],
  prohibitedRuntimes: [10, 12],
  restrictedPackages: [],
  maxConcurrency: 4,
  requireApprovalForHighRisk: true,
  requireCleanGit: true,
};

/**
 * Hierarchical policy merge: Organization -> Business Unit -> App Group -> Repository.
 * Stricter security rules (prohibited runtimes, restricted packages, lower concurrency,
 * mandatory approvals, clean git) can never be weakened by a child level.
 */
export function mergePolicies(...levels: Array<Partial<EnterprisePolicy> | undefined>): EnterprisePolicy {
  let acc: EnterprisePolicy = { ...DEFAULT_POLICY };
  for (const lvl of levels) {
    if (!lvl) continue;
    acc = {
      approvedTargets: lvl.approvedTargets
        ? acc.approvedTargets.filter((v) => lvl.approvedTargets!.includes(v))
        : acc.approvedTargets,
      prohibitedRuntimes: [...new Set([...acc.prohibitedRuntimes, ...(lvl.prohibitedRuntimes ?? [])])],
      restrictedPackages: [...new Set([...acc.restrictedPackages, ...(lvl.restrictedPackages ?? [])])],
      maxConcurrency: lvl.maxConcurrency !== undefined ? Math.min(acc.maxConcurrency, lvl.maxConcurrency) : acc.maxConcurrency,
      requireApprovalForHighRisk: acc.requireApprovalForHighRisk || Boolean(lvl.requireApprovalForHighRisk),
      requireCleanGit: acc.requireCleanGit || Boolean(lvl.requireCleanGit),
    };
  }
  return acc;
}

export interface FleetMetricsSummary {
  schema: 1;
  totalCampaigns: number;
  totalJobs: number;
  succeeded: number;
  failed: number;
  blockedUpstream: number;
  rolledBack: number;
  pendingApprovals: number;
  prsOpened: number;
}
