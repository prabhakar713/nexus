/**
 * Semantic Code Analysis (Phase 3).
 *
 * Unifies compatibility findings (`analyzeCompatibility`) and AST recipe sites (`runRecipes`)
 * into the 4 required semantic fix tiers:
 *   - safe-auto: deterministic, binding-proven automatic fix
 *   - conditional-auto: automatic when preconditions / outputFloor / typeAware hold
 *   - manual: requires human review or manual code change
 *   - unsupported: unsupported runtime/API scenario (e.g. Node < 14, removed V8/C++ internals)
 */

import path from 'node:path';
import { analyzeCompatibility } from './analyzer.js';
import type { MigrationRecommendation } from './types.js';
import type { SemanticFixTier } from '../core/recipe.js';
import { selectRecipesForTransition } from '../recipes/all.js';
import { runRecipes, type SiteReport } from '../core/runner.js';

export interface SemanticFinding {
  id: string;
  tier: SemanticFixTier;
  source: 'compat' | 'ast-site';
  ruleOrRecipe: string;
  file: string | null;
  line: number | null;
  message: string;
  autoFixable: boolean;
}

export interface SemanticAnalysisReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  counts: Record<SemanticFixTier, number>;
  findings: SemanticFinding[];
  unsupportedReasons: string[];
}

function classifyCompatFinding(f: MigrationRecommendation): SemanticFixTier {
  if (/v8-internals|openssl-legacy-engine|node-below-14|removed-cpp-api/i.test(f.ruleId)) {
    return 'unsupported';
  }
  if (f.autoFix) return 'safe-auto';
  if (f.severity === 'requires-testing') return 'conditional-auto';
  return 'manual';
}

function classifyAstSite(s: SiteReport): SemanticFixTier {
  if (s.confidence === 'SAFE' && s.action === 'edit') return 'safe-auto';
  if (
    s.reason.includes('output-floor-not-met') ||
    s.reason.includes('precondition') ||
    s.reason.includes('overlaps-another-edit')
  ) {
    return 'conditional-auto';
  }
  return 'manual';
}

export async function analyzeSemanticCompatibility(
  dir: string,
  fromMajor = 18,
  toMajor = 24,
): Promise<SemanticAnalysisReport> {
  const absDir = path.resolve(dir);
  const findings: SemanticFinding[] = [];
  const unsupportedReasons: string[] = [];

  if (fromMajor < 14) {
    unsupportedReasons.push(`Source Node.js major ${fromMajor} is below the minimum supported floor (14).`);
    findings.push({
      id: 'SEM-UNSUPPORTED-NODE',
      tier: 'unsupported',
      source: 'compat',
      ruleOrRecipe: 'NX-UNSUPPORTED-NODE-MAJOR',
      file: null,
      line: null,
      message: `Source Node.js ${fromMajor} is below supported Node 14 floor.`,
      autoFixable: false,
    });
  }

  const compat = await analyzeCompatibility(absDir, Math.max(14, fromMajor), toMajor);
  for (const f of compat.findings) {
    const tier = classifyCompatFinding(f);
    if (tier === 'unsupported') unsupportedReasons.push(f.title);
    findings.push({
      id: f.id,
      tier,
      source: 'compat',
      ruleOrRecipe: f.ruleId,
      file: f.filePath,
      line: f.line,
      message: f.title,
      autoFixable: f.autoFix,
    });
  }

  const selected = fromMajor < toMajor
    ? selectRecipesForTransition(Math.max(14, fromMajor), toMajor, { includeConfig: false }).map((r) => r.id)
    : [];
  if (selected.length > 0) {
    const run = await runRecipes(absDir, selected, { write: false });
    let idx = 1;
    for (const s of run.sites) {
      const tier = classifyAstSite(s);
      findings.push({
        id: `SITE-${String(idx++).padStart(3, '0')}`,
        tier,
        source: 'ast-site',
        ruleOrRecipe: s.recipe,
        file: s.file,
        line: s.startLine,
        message: `${s.recipe}: ${s.reason} (${s.action})`,
        autoFixable: tier === 'safe-auto',
      });
    }
  }

  const counts: Record<SemanticFixTier, number> = {
    'safe-auto': 0,
    'conditional-auto': 0,
    manual: 0,
    unsupported: 0,
  };
  for (const f of findings) counts[f.tier]++;

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    counts,
    findings,
    unsupportedReasons,
  };
}
