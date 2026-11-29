/**
 * Tamper-Evident Migration Attestation (Phase 7).
 *
 * Generates SLSA-style SHA-256 / HMAC-SHA256 signed attestations recording
 * source/target revisions, runtimes, applied recipes, dependency changes,
 * validation results, and approvers — never storing raw source code or secrets.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { NEXUS_VERSION } from '../core/version.js';

export interface MigrationAttestationInput {
  repositoryId: string;
  sourceRevision: string;
  targetRevision: string;
  sourceRuntime: string;
  targetRuntime: string;
  appliedRecipes: string[];
  dependencyChanges: Array<{ name: string; from?: string; to: string }>;
  validationPassed: boolean;
  approvedBy?: string;
  timestamp?: string;
}

export interface MigrationAttestation extends MigrationAttestationInput {
  schema: 1;
  kind: 'nexus-migration-attestation/v1';
  toolVersion: string;
  timestamp: string;
  payloadSha256: string;
  hmacSha256?: string;
}

export function createMigrationAttestation(
  input: MigrationAttestationInput,
  signingSecret?: string,
): MigrationAttestation {
  const base = {
    schema: 1 as const,
    kind: 'nexus-migration-attestation/v1' as const,
    toolVersion: NEXUS_VERSION,
    repositoryId: input.repositoryId,
    sourceRevision: input.sourceRevision,
    targetRevision: input.targetRevision,
    sourceRuntime: input.sourceRuntime,
    targetRuntime: input.targetRuntime,
    appliedRecipes: [...input.appliedRecipes],
    dependencyChanges: [...input.dependencyChanges],
    validationPassed: input.validationPassed,
    ...(input.approvedBy ? { approvedBy: input.approvedBy } : {}),
    timestamp: input.timestamp ?? new Date().toISOString(),
  };

  const canonical = JSON.stringify(base);
  const payloadSha256 = createHash('sha256').update(canonical, 'utf8').digest('hex');
  const hmacSha256 = signingSecret
    ? createHmac('sha256', signingSecret).update(payloadSha256, 'utf8').digest('hex')
    : undefined;

  return {
    ...base,
    payloadSha256,
    ...(hmacSha256 ? { hmacSha256 } : {}),
  };
}

export function verifyMigrationAttestation(
  attestation: MigrationAttestation,
  signingSecret?: string,
): { valid: boolean; reason?: string } {
  const { payloadSha256, hmacSha256, ...rest } = attestation;
  const computed = createHash('sha256').update(JSON.stringify(rest), 'utf8').digest('hex');
  if (computed !== payloadSha256) {
    return { valid: false, reason: 'Attestation payload SHA-256 mismatch (tampered).' };
  }
  if (signingSecret) {
    if (!hmacSha256) return { valid: false, reason: 'Missing HMAC signature.' };
    const expectedHmac = createHmac('sha256', signingSecret).update(payloadSha256, 'utf8').digest('hex');
    const a = Buffer.from(hmacSha256, 'utf8');
    const b = Buffer.from(expectedHmac, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Invalid attestation HMAC signature.' };
    }
  }
  return { valid: true };
}
