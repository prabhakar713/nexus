/**
 * Plugin Trust, Signing, Enterprise Policy & Level 1-5 Certification (Phase 11 Stage D).
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { SdkPluginMetadata } from './sdk.js';

export type PluginTrustState =
  | 'unverified'
  | 'under-review'
  | 'approved'
  | 'trusted'
  | 'deprecated'
  | 'revoked'
  | 'disabled';

export type PluginCertificationLevel = 0 | 1 | 2 | 3 | 4 | 5;

export interface PluginTrustRecord {
  pluginId: string;
  version: string;
  author: string;
  trustState: PluginTrustState;
  integritySha256: string;
  signatureHmac?: string;
  certificationLevel: PluginCertificationLevel;
  updatedAt: string;
}

export interface EnterprisePluginPolicy {
  environment: 'development' | 'staging' | 'production';
  allowedPublishers: string[];
  blockedPluginIds: string[];
  approvedPluginVersions: Record<string, string[]>;
  requireSignatureInProd: boolean;
}

export function signPluginPayload(sourceBytes: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(sourceBytes).digest('hex');
}

export function verifyPluginSignature(sourceBytes: Buffer | string, signature: string, secret: string): boolean {
  const expected = signPluginPayload(sourceBytes, secret);
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function computePluginSha256(sourceBytes: Buffer | string): string {
  return createHash('sha256').update(sourceBytes).digest('hex');
}

export function evaluateEnterprisePluginPolicy(
  meta: SdkPluginMetadata,
  trustState: PluginTrustState,
  policy: EnterprisePluginPolicy,
  hasValidSignature: boolean,
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (policy.blockedPluginIds.includes(meta.id)) {
    reasons.push(`Plugin "${meta.id}" is explicitly blocked by enterprise policy.`);
  }
  if (trustState === 'revoked' || trustState === 'disabled') {
    reasons.push(`Plugin "${meta.id}" is in "${trustState}" trust state.`);
  }
  if (policy.allowedPublishers.length > 0 && !policy.allowedPublishers.includes(meta.author)) {
    reasons.push(`Publisher "${meta.author}" is not in allowedPublishers.`);
  }
  if (policy.environment === 'production') {
    if (trustState !== 'approved' && trustState !== 'trusted') {
      reasons.push(`Production requires "approved" or "trusted" plugin state (got "${trustState}").`);
    }
    const allowedVers = policy.approvedPluginVersions[meta.id];
    if (allowedVers && !allowedVers.includes(meta.version)) {
      reasons.push(`Version "${meta.version}" is not approved for production.`);
    }
    if (policy.requireSignatureInProd && !hasValidSignature) {
      reasons.push('Production policy requires a valid HMAC/integrity signature.');
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

export function certifyPlugin(evidence: {
  manifestValid: boolean;
  functionalTestsPassed: boolean;
  compatibilityVerified: boolean;
  securityIsolationPassed: boolean;
  enterprisePolicyApproved: boolean;
}): { level: PluginCertificationLevel; label: string } {
  if (!evidence.manifestValid) return { level: 0, label: 'Uncertified' };
  if (!evidence.functionalTestsPassed) return { level: 1, label: 'Level 1 — Structurally valid' };
  if (!evidence.compatibilityVerified) return { level: 2, label: 'Level 2 — Functionally tested' };
  if (!evidence.securityIsolationPassed) return { level: 3, label: 'Level 3 — Compatibility verified' };
  if (!evidence.enterprisePolicyApproved) return { level: 4, label: 'Level 4 — Security reviewed' };
  return { level: 5, label: 'Level 5 — Enterprise approved' };
}
