/**
 * Enterprise Approval, RBAC, Hierarchical Policy & Fleet Observability (Prompt 12 Sections 9, 10, 13).
 *
 * Enforces role-based authorization at the API/execution layer, merges policies
 * from Organization -> Business Unit -> App Group -> Repository without ever
 * weakening stricter security rules, and computes real-data fleet metrics.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ACTION_ROLES,
  assertAuthorized,
  type ControlPlaneAction,
  type EnterpriseRole,
} from './rbac.js';

export { ACTION_ROLES, assertAuthorized, type ControlPlaneAction, type EnterpriseRole };

export interface SignedRoleTokenPayload {
  sub: string;
  role: EnterpriseRole;
  exp: number;
}

/** Issue an HMAC-SHA256 signed role token for control-plane authentication. */
export function issueAuthToken(sub: string, role: EnterpriseRole, secret: string, ttlSeconds = 3600): string {
  if (!secret || secret.length < 16) {
    throw new Error('Auth token signing requires a secret of at least 16 characters.');
  }
  const payload: SignedRoleTokenPayload = {
    sub,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/** Verify an HMAC-SHA256 signed role token and return its payload. */
export function verifyAuthToken(token: string, secret: string): SignedRoleTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Malformed auth token.');
  }
  const [encoded, sig] = parts;
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error('Invalid auth token signature.');
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedRoleTokenPayload;
  if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Auth token expired.');
  }
  if (!ACTION_ROLES['read-metrics'].includes(payload.role)) {
    throw new Error(`Unknown role in auth token: ${String(payload.role)}`);
  }
  return payload;
}

/** Authenticate a signed token and authorize the requested control-plane action. */
export function assertTokenAuthorized(token: string, secret: string, action: ControlPlaneAction): SignedRoleTokenPayload {
  const payload = verifyAuthToken(token, secret);
  assertAuthorized(payload.role, action);
  return payload;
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
