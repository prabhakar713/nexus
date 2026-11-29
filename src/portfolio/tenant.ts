/**
 * Multi-Tenant Organization Hierarchy & Server-Side Access Control (Phase 12 Stage B).
 */

export type PortfolioRole =
  | 'org-admin'
  | 'platform-admin'
  | 'eng-leader'
  | 'eng-manager'
  | 'migration-operator'
  | 'developer'
  | 'auditor'
  | 'read-only';

export interface OrganizationTenant {
  orgId: string;
  name: string;
  businessUnits: Array<{ id: string; name: string; departments: string[] }>;
  teams: Array<{ id: string; name: string; departmentId: string; lead: string }>;
  projects: Array<{ id: string; name: string; teamId: string }>;
  createdAt: string;
}

export class TenantIsolationError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'TenantIsolationError';
  }
}

/**
 * Enforce strict server-side tenant boundary so one organization can never read
 * or mutate another organization's repositories, plans, or reports.
 */
export function assertTenantAccess(actorOrgId: string, resourceOrgId: string): void {
  if (!actorOrgId || !resourceOrgId || actorOrgId !== resourceOrgId) {
    throw new TenantIsolationError(
      `Cross-tenant access denied: actor org "${actorOrgId}" cannot access resource belonging to org "${resourceOrgId}".`,
    );
  }
}

export function assertPortfolioRole(role: PortfolioRole, allowed: PortfolioRole[]): void {
  if (!allowed.includes(role)) {
    throw new TenantIsolationError(`Portfolio role "${role}" is not permitted for this operation.`);
  }
}
