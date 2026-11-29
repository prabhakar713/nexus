/**
 * Controlled Node.js Release Intelligence Collector (Phase 10 Stage B).
 *
 * Ingests external release notes, deprecation notices, and maintainer advisories
 * as untrusted input, validates schemas, preserves URL provenance & SHA-256
 * checksums, detects conflicts and stale records, and stages proposals for
 * human review without silently overwriting approved knowledge.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { sanitizeUntrustedInput } from '../ai/safety.js';
import { writeOutputAtomic } from '../core/safe-write.js';

export const UpstreamReleaseRecordSchema = z.object({
  id: z.string().min(3),
  sourceType: z.enum(['nodejs-release', 'nodejs-deprecation', 'v8-release', 'npm-release', 'framework-guide', 'security-advisory']),
  sourceUrl: z.string().url(),
  retrievedAt: z.string().datetime(),
  affectedMajors: z.array(z.number().int().min(10).max(30)).min(1),
  subject: z.string().min(2),
  changeKind: z.enum(['deprecated', 'removed', 'behavior-change', 'security', 'dependency-constraint']),
  summary: z.string().min(5),
  recommendedAction: z.string().min(3),
  confidence: z.enum(['verified-fact', 'inferred']).default('verified-fact'),
});

export type UpstreamReleaseRecord = z.infer<typeof UpstreamReleaseRecordSchema>;

export interface StagedKnowledgeRecord extends UpstreamReleaseRecord {
  checksumSha256: string;
  reviewStatus: 'pending-review' | 'approved' | 'rejected' | 'conflicted';
  conflictWithIds: string[];
  stale: boolean;
}

export interface IngestionBatchResult {
  staged: StagedKnowledgeRecord[];
  rejectedInvalid: Array<{ index: number; error: string }>;
  conflictsDetected: Array<{ recordId: string; conflictsWith: string }>;
  staleCount: number;
}

export class ReleaseIntelligenceCollector {
  private readonly approved = new Map<string, StagedKnowledgeRecord>();
  private readonly pending = new Map<string, StagedKnowledgeRecord>();
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const snap = JSON.parse(readFileSync(this.storePath, 'utf8')) as {
        approved?: StagedKnowledgeRecord[];
        pending?: StagedKnowledgeRecord[];
      };
      for (const a of snap.approved ?? []) this.approved.set(a.id, a);
      for (const p of snap.pending ?? []) this.pending.set(p.id, p);
    }
  }

  private persist(): void {
    if (!this.storePath) return;
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeOutputAtomic(
      abs,
      Buffer.from(
        JSON.stringify({ schema: 1, approved: [...this.approved.values()], pending: [...this.pending.values()] }, null, 2) + '\n',
        'utf8',
      ),
    );
  }

  ingest(
    rawRecords: unknown[],
    opts: { maxAgeDays?: number; nowMs?: number } = {},
  ): IngestionBatchResult {
    const maxAgeMs = (opts.maxAgeDays ?? 180) * 86_400_000;
    const nowMs = opts.nowMs ?? Date.now();
    const staged: StagedKnowledgeRecord[] = [];
    const rejectedInvalid: Array<{ index: number; error: string }> = [];
    const conflictsDetected: Array<{ recordId: string; conflictsWith: string }> = [];
    let staleCount = 0;

    rawRecords.forEach((raw, index) => {
      const parsed = UpstreamReleaseRecordSchema.safeParse(raw);
      if (!parsed.success) {
        rejectedInvalid.push({ index, error: parsed.error.issues.map((i) => i.message).join('; ') });
        return;
      }

      const data = parsed.data;
      const sanitizedSummary = sanitizeUntrustedInput(data.summary).sanitized;
      const sanitizedAction = sanitizeUntrustedInput(data.recommendedAction).sanitized;
      const retrievedMs = Date.parse(data.retrievedAt);
      const stale = Number.isFinite(retrievedMs) ? nowMs - retrievedMs > maxAgeMs : true;
      if (stale) staleCount++;

      const checksumSha256 = createHash('sha256')
        .update(JSON.stringify({ ...data, summary: sanitizedSummary, recommendedAction: sanitizedAction }), 'utf8')
        .digest('hex');

      const conflictWithIds: string[] = [];
      for (const existing of [...this.approved.values(), ...this.pending.values()]) {
        if (
          existing.id !== data.id &&
          existing.subject === data.subject &&
          existing.changeKind !== data.changeKind
        ) {
          conflictWithIds.push(existing.id);
          conflictsDetected.push({ recordId: data.id, conflictsWith: existing.id });
        }
      }

      const rec: StagedKnowledgeRecord = {
        ...data,
        summary: sanitizedSummary,
        recommendedAction: sanitizedAction,
        checksumSha256,
        reviewStatus: conflictWithIds.length > 0 ? 'conflicted' : 'pending-review',
        conflictWithIds,
        stale,
      };
      this.pending.set(rec.id, rec);
      staged.push(rec);
    });

    this.persist();
    return { staged, rejectedInvalid, conflictsDetected, staleCount };
  }

  approveRecord(id: string): StagedKnowledgeRecord {
    const rec = this.pending.get(id);
    if (!rec) throw new Error(`Pending knowledge record "${id}" not found.`);
    if (rec.reviewStatus === 'conflicted') {
      throw new Error(`Cannot approve conflicted knowledge record "${id}" until conflicts are resolved.`);
    }
    const approvedRec: StagedKnowledgeRecord = { ...rec, reviewStatus: 'approved' };
    this.approved.set(id, approvedRec);
    this.pending.delete(id);
    this.persist();
    return approvedRec;
  }

  listPendingReview(): StagedKnowledgeRecord[] {
    return [...this.pending.values()];
  }

  listApproved(): StagedKnowledgeRecord[] {
    return [...this.approved.values()];
  }
}

const RawNodeDistEntrySchema = z.object({
  version: z.string(),
  date: z.string(),
  lts: z.union([z.string(), z.literal(false)]),
  npm: z.string().optional(),
  v8: z.string().optional(),
  openssl: z.string().optional(),
});

/**
 * Fetch and normalize official Node.js release metadata from `https://nodejs.org/dist/index.json`
 * (strict HTTPS allowlist). Fails closed if network is unavailable.
 */
export async function fetchNodeReleaseCatalogSnapshot(
  opts: { endpoint?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<UpstreamReleaseRecord[]> {
  const endpoint = opts.endpoint ?? 'https://nodejs.org/dist/index.json';
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.hostname !== 'nodejs.org') {
    throw new Error(`Untrusted Node.js release endpoint rejected: ${endpoint}`);
  }
  const fetchFn = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await fetchFn(endpoint, { signal: controller.signal });
    if (!res.ok) throw new Error(`Node.js release feed HTTP ${res.status}`);
    const raw = (await res.json()) as unknown[];
    const seenMajors = new Set<number>();
    const out: UpstreamReleaseRecord[] = [];
    const retrievedAt = new Date().toISOString();
    for (const item of raw) {
      const parsed = RawNodeDistEntrySchema.safeParse(item);
      if (!parsed.success) continue;
      const major = Number(parsed.data.version.replace(/^v/, '').split('.')[0]);
      if (!Number.isInteger(major) || major < 14 || seenMajors.has(major)) continue;
      seenMajors.add(major);
      out.push({
        id: `nodejs-dist-v${major}`,
        sourceType: 'nodejs-release',
        sourceUrl: 'https://nodejs.org/dist/index.json',
        retrievedAt,
        affectedMajors: [major],
        subject: `node-${major}`,
        changeKind: 'behavior-change',
        summary: `Node.js ${parsed.data.version} (LTS=${String(parsed.data.lts)}, V8=${parsed.data.v8 ?? 'n/a'}, OpenSSL=${parsed.data.openssl ?? 'n/a'}).`,
        recommendedAction: `Verify compatibility against Node.js ${major}.`,
        confidence: 'verified-fact',
      });
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}
