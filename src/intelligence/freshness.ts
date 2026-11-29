/**
 * Knowledge Freshness & Staleness Detection Engine (Phase 18).
 *
 * Evaluates staged and approved release intelligence records against
 * retention/revalidation windows and CompatibilityKnowledgeGraph recipe links
 * without ever deleting historical compatibility records.
 */

import type { CompatibilityKnowledgeGraph } from './compat-graph.js';
import type { ReleaseIntelligenceCollector, StagedKnowledgeRecord } from './release-collector.js';

export type KnowledgeFreshnessState =
  | 'current'
  | 'needs-review'
  | 'stale'
  | 'conflicting'
  | 'unsupported'
  | 'deprecated';

export interface KnowledgeFreshnessEntry {
  recordId: string;
  subject: string;
  sourceUrl: string;
  retrievedAt: string;
  affectedMajors: number[];
  state: KnowledgeFreshnessState;
  confidence: 'verified-fact' | 'inferred';
  reason: string;
  affectedRecipes: string[];
  actionRequired: boolean;
}

export interface KnowledgeFreshnessReport {
  evaluatedAt: string;
  totalRecords: number;
  countsByState: Record<KnowledgeFreshnessState, number>;
  entries: KnowledgeFreshnessEntry[];
}

export function evaluateKnowledgeFreshness(
  collector: ReleaseIntelligenceCollector,
  graph: CompatibilityKnowledgeGraph,
  opts: { maxAgeDays?: number; nowMs?: number; supportedMajors?: number[] } = {},
): KnowledgeFreshnessReport {
  const maxAgeDays = opts.maxAgeDays ?? 180;
  const maxAgeMs = maxAgeDays * 86_400_000;
  const nowMs = opts.nowMs ?? Date.now();
  const supported = new Set(opts.supportedMajors ?? [14, 16, 18, 20, 22, 24]);

  const records: StagedKnowledgeRecord[] = [
    ...collector.listApproved(),
    ...collector.listPendingReview(),
  ];

  const countsByState: Record<KnowledgeFreshnessState, number> = {
    current: 0,
    'needs-review': 0,
    stale: 0,
    conflicting: 0,
    unsupported: 0,
    deprecated: 0,
  };

  const entries: KnowledgeFreshnessEntry[] = records.map((rec) => {
    const affectedRecipes = new Set<string>();
    for (const kind of ['builtin-api', 'package', 'framework', 'native-addon'] as const) {
      for (const rel of graph.queryByTarget(kind, rec.subject)) {
        for (const rId of rel.recipeIds) affectedRecipes.add(rId);
      }
    }

    const ageMs = nowMs - Date.parse(rec.retrievedAt);
    const isStale = rec.stale || (Number.isFinite(ageMs) && ageMs > maxAgeMs);
    const hasUnsupportedMajor = rec.affectedMajors.every((m) => !supported.has(m));

    let state: KnowledgeFreshnessState = 'current';
    let reason = `Verified within ${maxAgeDays}-day freshness window.`;

    if (rec.reviewStatus === 'conflicted' || rec.conflictWithIds.length > 0) {
      state = 'conflicting';
      reason = `Conflicts with record(s): ${rec.conflictWithIds.join(', ') || 'upstream mismatch'}.`;
    } else if (hasUnsupportedMajor) {
      state = 'unsupported';
      reason = `Targets unsupported Node.js major(s): ${rec.affectedMajors.join(', ')}.`;
    } else if (isStale) {
      state = 'stale';
      reason = `Last retrieved ${rec.retrievedAt} exceeds ${maxAgeDays}-day revalidation policy.`;
    } else if (rec.reviewStatus === 'pending-review') {
      state = 'needs-review';
      reason = 'Staged upstream record awaiting maintainer review and approval.';
    } else if (rec.changeKind === 'deprecated') {
      state = 'deprecated';
      reason = `Subject "${rec.subject}" is marked deprecated in Node.js ${rec.affectedMajors.join(', ')}.`;
    }

    countsByState[state]++;
    return {
      recordId: rec.id,
      subject: rec.subject,
      sourceUrl: rec.sourceUrl,
      retrievedAt: rec.retrievedAt,
      affectedMajors: rec.affectedMajors,
      state,
      confidence: rec.confidence,
      reason,
      affectedRecipes: [...affectedRecipes],
      actionRequired: state === 'conflicting' || state === 'stale' || state === 'needs-review',
    };
  });

  return {
    evaluatedAt: new Date(nowMs).toISOString(),
    totalRecords: entries.length,
    countsByState,
    entries,
  };
}
