/**
 * Pure RBAC role and action authorization helpers (zero clock / I/O dependencies).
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

export const ACTION_ROLES: Record<ControlPlaneAction, EnterpriseRole[]> = {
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
