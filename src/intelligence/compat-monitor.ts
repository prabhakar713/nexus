/**
 * Continuous Compatibility Monitoring Workflow (Phase 10 Stage F).
 *
 * Compares incoming upstream release snapshots against the CompatibilityKnowledgeGraph,
 * identifies affected compatibility records and recipes, flags stale records, and
 * produces a maintainer review report without modifying approved recipes.
 */

import { CompatibilityKnowledgeGraph } from './compat-graph.js';
import { ReleaseIntelligenceCollector, type IngestionBatchResult } from './release-collector.js';

export interface CompatibilityMonitorReport {
  checkedAt: string;
  ingestion: IngestionBatchResult;
  affectedRecipes: string[];
  affectedEntities: string[];
  staleRecordsCount: number;
  requiresMaintainerApproval: boolean;
  summary: string;
}

export function runCompatibilityMonitor(
  upstreamRecords: unknown[],
  graph: CompatibilityKnowledgeGraph,
  collector = new ReleaseIntelligenceCollector(),
  opts: { maxAgeDays?: number; nowMs?: number } = {},
): CompatibilityMonitorReport {
  const ingestion = collector.ingest(upstreamRecords, opts);
  const affectedRecipes = new Set<string>();
  const affectedEntities = new Set<string>();

  for (const rec of ingestion.staged) {
    affectedEntities.add(rec.subject);
    for (const kind of ['builtin-api', 'package', 'framework', 'native-addon'] as const) {
      const hits = graph.queryByTarget(kind, rec.subject);
      for (const h of hits) {
        for (const rId of h.recipeIds) affectedRecipes.add(rId);
      }
    }
  }

  const requiresMaintainerApproval =
    ingestion.staged.length > 0 || ingestion.conflictsDetected.length > 0 || ingestion.staleCount > 0;

  return {
    checkedAt: new Date(opts.nowMs ?? Date.now()).toISOString(),
    ingestion,
    affectedRecipes: [...affectedRecipes],
    affectedEntities: [...affectedEntities],
    staleRecordsCount: ingestion.staleCount,
    requiresMaintainerApproval,
    summary: `Staged ${ingestion.staged.length} upstream record(s), ${ingestion.rejectedInvalid.length} invalid, ${ingestion.conflictsDetected.length} conflict(s), ${affectedRecipes.size} affected recipe(s).`,
  };
}
