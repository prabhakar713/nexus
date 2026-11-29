/**
 * Recipe Health & Quality Monitor (Phase 18).
 *
 * Aggregates RecipeGovernanceRegistry lifecycle state, KnowledgeFreshnessReport
 * alerts, and FailureIntelligenceStore regressions into per-recipe health
 * metrics without ever silently mutating approved recipes.
 */

import type { RecipeGovernanceRegistry, RecipeLifecycleStage } from '../recipes/governance.js';
import type { FailureIntelligenceStore } from './failure-intelligence.js';
import type { KnowledgeFreshnessReport } from './freshness.js';

export type RecipeHealthStatus = 'healthy' | 'degraded' | 'stale-knowledge' | 'disabled';

export interface RecipeHealthEntry {
  recipeId: string;
  version: string;
  stage: RecipeLifecycleStage;
  healthStatus: RecipeHealthStatus;
  fixtureTestPassed: boolean;
  falsePositivesCount: number;
  falseNegativesCount: number;
  linkedFailuresCount: number;
  staleKnowledgeAlerts: number;
  confidence: number;
}

export interface RecipeHealthReport {
  evaluatedAt: string;
  totalRecipes: number;
  healthyCount: number;
  degradedCount: number;
  staleKnowledgeCount: number;
  disabledCount: number;
  recipes: RecipeHealthEntry[];
}

export function evaluateRecipeHealth(
  registry: RecipeGovernanceRegistry,
  freshness: KnowledgeFreshnessReport,
  failures: FailureIntelligenceStore,
): RecipeHealthReport {
  const allFailures = failures.list();
  const entries: RecipeHealthEntry[] = [];
  let healthyCount = 0;
  let degradedCount = 0;
  let staleKnowledgeCount = 0;
  let disabledCount = 0;

  for (const r of registry.listAll()) {
    const linkedFailuresCount = allFailures.filter((f) => f.recipeId === r.id).length;
    const staleKnowledgeAlerts = freshness.entries.filter(
      (e) => e.affectedRecipes.includes(r.id) && (e.state === 'stale' || e.state === 'conflicting'),
    ).length;

    let healthStatus: RecipeHealthStatus = 'healthy';
    if (r.stage === 'disabled' || r.stage === 'rejected') {
      healthStatus = 'disabled';
      disabledCount++;
    } else if (staleKnowledgeAlerts > 0) {
      healthStatus = 'stale-knowledge';
      staleKnowledgeCount++;
    } else if (linkedFailuresCount > 0 || r.falsePositivesCount > 0 || !r.fixtureTestPassed) {
      healthStatus = 'degraded';
      degradedCount++;
    } else {
      healthyCount++;
    }

    entries.push({
      recipeId: r.id,
      version: r.version,
      stage: r.stage,
      healthStatus,
      fixtureTestPassed: r.fixtureTestPassed,
      falsePositivesCount: r.falsePositivesCount,
      falseNegativesCount: r.falseNegativesCount,
      linkedFailuresCount,
      staleKnowledgeAlerts,
      confidence: r.confidence,
    });
  }

  return {
    evaluatedAt: new Date().toISOString(),
    totalRecipes: entries.length,
    healthyCount,
    degradedCount,
    staleKnowledgeCount,
    disabledCount,
    recipes: entries,
  };
}
