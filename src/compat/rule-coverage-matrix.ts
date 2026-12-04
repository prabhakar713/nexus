/**
 * WS3.1 Node.js Official Deprecation Rule-Coverage Matrix (Node 14 -> 24).
 *
 * Maps Node.js DEP codes to Nexus detect rules and automated recipes, and
 * validates that every mapped rule ID exists in ALL_RULES and every recipe ID
 * exists in RECIPES.
 */

import { ALL_RULES } from '../detect/rules.js';
import { RECIPES } from '../recipes/index.js';

export interface DeprecationCoverageEntry {
  depCode: string;
  api: string;
  removedOrChangedInMajor: number;
  detectRuleIds: string[];
  recipeIds: string[];
  coverageStatus: 'covered-with-recipe' | 'covered-detect-only' | 'intentionally-not-covered';
  note?: string;
}

export const NODE_DEPRECATION_COVERAGE_MATRIX: DeprecationCoverageEntry[] = [
  { depCode: 'DEP0005', api: 'Buffer() / new Buffer()', removedOrChangedInMajor: 10, detectRuleIds: ['NX-R011', 'NX-R012'], recipeIds: ['nexus.buffer-ctor-literal'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0030', api: 'SlowBuffer', removedOrChangedInMajor: 25, detectRuleIds: ['NX-R004'], recipeIds: ['nexus.slowbuffer'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0049', api: 'util.isBuffer()', removedOrChangedInMajor: 23, detectRuleIds: ['NX-R016'], recipeIds: ['nexus.util-is-buffer'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0050', api: 'util.isArray()', removedOrChangedInMajor: 25, detectRuleIds: ['NX-R009'], recipeIds: ['nexus.util-is-array'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0060', api: 'util._extend()', removedOrChangedInMajor: 24, detectRuleIds: ['NX-R007'], recipeIds: ['nexus.util-extend'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0081', api: 'fs.truncate(fd)', removedOrChangedInMajor: 24, detectRuleIds: ['NX-R018'], recipeIds: ['nexus.fs-truncate-fd'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0100', api: 'process.assert()', removedOrChangedInMajor: 23, detectRuleIds: ['NX-R006'], recipeIds: ['nexus.process-assert'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0147', api: 'fs.rmdir({ recursive: true })', removedOrChangedInMajor: 16, detectRuleIds: ['NX-R002'], recipeIds: [], coverageStatus: 'covered-detect-only' },
  { depCode: 'DEP0169', api: 'url.parse()', removedOrChangedInMajor: 24, detectRuleIds: ['NX-R015'], recipeIds: ['nexus.url-parse'], coverageStatus: 'covered-with-recipe' },
  { depCode: 'DEP0176', api: 'fs.F_OK / R_OK / W_OK / X_OK', removedOrChangedInMajor: 24, detectRuleIds: ['NX-R005'], recipeIds: ['nexus.fs-access-constants'], coverageStatus: 'covered-with-recipe' },
];

export function verifyRuleCoverageMatrix(): {
  ok: boolean;
  missingRuleIds: string[];
  missingRecipeIds: string[];
} {
  const knownRules = new Set(ALL_RULES.map((r) => r.id));
  const knownRecipes = new Set(RECIPES.map((r) => r.id));
  const missingRuleIds: string[] = [];
  const missingRecipeIds: string[] = [];

  for (const entry of NODE_DEPRECATION_COVERAGE_MATRIX) {
    for (const rid of entry.detectRuleIds) {
      if (!knownRules.has(rid)) missingRuleIds.push(`${entry.depCode}:${rid}`);
    }
    for (const rcid of entry.recipeIds) {
      if (!knownRecipes.has(rcid)) missingRecipeIds.push(`${entry.depCode}:${rcid}`);
    }
  }

  return {
    ok: missingRuleIds.length === 0 && missingRecipeIds.length === 0,
    missingRuleIds,
    missingRecipeIds,
  };
}
