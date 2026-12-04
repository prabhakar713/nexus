/**
 * Compatibility Analyzer — orchestrates existing detection infrastructure to
 * produce a typed CompatAnalysisResult.
 *
 * Pipeline:
 *   1. CompatibilityKnowledgeBase.getRules(from, to)      — KB rules for the transition
 *   2. detectInDir(dir)                                    — AST + config findings
 *   3. Map each finding → MigrationRecommendation          — with risk score
 *   4. selectRecipesForTransition(from, to)               — available auto-fixes
 *   5. Mark autoFix and aggregate summary
 *
 * No new detection logic is introduced; this is orchestration only.
 */

import path from 'node:path';
import { existsSync } from 'node:fs';
import { detectInDir } from '../detect/index.js';
import { analyseLockfile } from '../commands/deps.js';
import { planMigration, loadKnowledgeBase } from '../kb/index.js';
import { selectRecipesForTransition } from '../recipes/all.js';
import { getCompatKB } from './knowledge-base.js';
import { scoreRisk, classificationToSeverity } from './risk.js';
import {
  type CompatAnalysisResult,
  type MigrationRecommendation,
  type CompatibilityRule,
  type RiskLevel,
  type CompatSeverity,
} from './types.js';
import type { Confidence } from '../core/confidence.js';

export interface AnalyzeOptions {
  /** If true, skip AST detection (faster — KB rules only). Default: false. */
  kbOnly?: boolean;
  /** Include config recipes in recipe selection. Default: true. */
  includeConfig?: boolean;
}

/** Verified mapping from NX-R* detect rule IDs to automated nexus.* recipe IDs. */
export const DETECT_RULE_TO_RECIPES: Record<string, string[]> = {
  'NX-R004': ['nexus.slowbuffer'],
  'NX-R005': ['nexus.fs-access-constants'],
  'NX-R006': ['nexus.process-assert'],
  'NX-R007': ['nexus.util-extend'],
  'NX-R009': ['nexus.util-is-array'],
  'NX-R010': ['nexus.import-assertions-to-attributes'],
  'NX-R012': ['nexus.buffer-ctor-literal'],
  'NX-R016': ['nexus.util-is-typeof', 'nexus.util-is-buffer', 'nexus.util-is-types'],
  'NX-R017': ['nexus.dirent-path'],
  'NX-R018': ['nexus.fs-truncate-fd'],
  'NX-R021': ['nexus.create-require-from-path'],
  'NX-R030': ['nexus.crypto-hash-ctor'],
  'NX-R031': ['nexus.add-new-to-node-classes'],
  'NX-R032': ['nexus.dns-lookup-numeric-family'],
  'NX-R034': ['nexus.process-mainmodule'],
};

/** Map Severity to CompatSeverity (they share the same string values). */
function detectSeverityToCompatSeverity(s: string): CompatSeverity {
  if (s === 'must-fix') return 'must-fix';
  if (s === 'requires-testing') return 'requires-testing';
  if (s === 'verify') return 'verify';
  return 'recommended';
}

/** Map CompatSeverity to RiskLevel string key for the summary. */
function riskLevelToSummaryKey(r: RiskLevel): 'critical' | 'high' | 'medium' | 'low' | 'informational' {
  switch (r) {
    case 'Critical':      return 'critical';
    case 'High':          return 'high';
    case 'Medium':        return 'medium';
    case 'Low':           return 'low';
    case 'Informational': return 'informational';
  }
}

/**
 * Run the full compatibility analysis for a directory.
 *
 * @param dir       — absolute path to the project root
 * @param fromMajor — source Node.js major (e.g. 18)
 * @param toMajor   — target Node.js major (e.g. 24)
 * @param opts      — optional tuning flags
 */
export async function analyzeCompatibility(
  dir: string,
  fromMajor: number,
  toMajor: number,
  opts: AnalyzeOptions = {},
): Promise<CompatAnalysisResult> {
  const absDir = path.resolve(dir);
  const kb = getCompatKB();

  // ---- Step 1: Collect KB rules for this transition ----------------------
  const selectedRecipes = selectRecipesForTransition(fromMajor, toMajor, {
    includeConfig: opts.includeConfig ?? true,
  });
  const recipeIds = new Set(selectedRecipes.map((r) => r.id));

  // Register auto-fix IDs so the KB can mark rules correctly
  kb.registerAutoFixRecipeIds([...recipeIds]);

  const rules: CompatibilityRule[] = kb.getRules(fromMajor, toMajor);

  // Build a map from detectRuleId → KB rule (for enriching AST findings)
  const detectRuleToKbRule = new Map<string, CompatibilityRule>();
  for (const rule of rules) {
    for (const dId of rule.detectRuleIds) {
      detectRuleToKbRule.set(dId, rule);
    }
  }

  // ---- Step 2: AST + config detection (unless kbOnly) -------------------
  const findings: MigrationRecommendation[] = [];
  let recId = 1;

  if (!opts.kbOnly) {
    const detectReport = await detectInDir(absDir);

    for (const finding of detectReport.findings) {
      const severity = detectSeverityToCompatSeverity(finding.severity);
      const confidence = finding.confidence as Confidence;
      const riskLevel = scoreRisk(severity, confidence);

      // Enrich from KB rule if cross-reference exists
      const kbRule = detectRuleToKbRule.get(finding.ruleId);
      const mappedRecipes = DETECT_RULE_TO_RECIPES[finding.ruleId] ?? [];
      const autoFix =
        recipeIds.has(finding.ruleId) ||
        mappedRecipes.some((id) => recipeIds.has(id)) ||
        (kbRule ? kbRule.autoFixAvailable : false);

      findings.push({
        id: `REC-${String(recId++).padStart(3, '0')}`,
        ruleId: finding.ruleId,
        title: kbRule?.title ?? finding.message.split('.')[0]!.slice(0, 100),
        filePath: finding.file,
        line: finding.line,
        severity,
        riskLevel,
        autoFix,
        action: kbRule?.action ?? finding.message,
        source: kbRule?.sources[0] ?? 'https://nodejs.org/en/blog/',
        evidence: kbRule?.evidence ?? 'verified',
      });
    }

    // ---- Step 2b: Lockfile dependency compatibility (if any lockfile exists) ----
    const LOCKFILE_NAMES = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml'] as const;
    const detectedLockfile = LOCKFILE_NAMES.find((f) => existsSync(path.join(absDir, f)));
    if (detectedLockfile) {
      try {
        const depsReport = analyseLockfile(absDir, toMajor);
        for (const inc of depsReport.incompatibleEngines) {
          findings.push({
            id: `REC-${String(recId++).padStart(3, '0')}`,
            ruleId: 'NX-DEP-ENGINE',
            title: `Dependency ${inc.name}@${inc.version} declares engines.node "${inc.enginesNode}"`,
            filePath: detectedLockfile,
            line: null,
            severity: 'requires-testing',
            riskLevel: 'Medium',
            autoFix: false,
            action: `Verify or upgrade ${inc.name} for Node ${toMajor} compatibility (declared engines.node: ${inc.enginesNode}).`,
            source: 'https://docs.npmjs.com/cli/configuring-npm/package-json#engines',
            evidence: 'verified',
          });
        }
        for (const nativePkg of depsReport.nativeHints) {
          findings.push({
            id: `REC-${String(recId++).padStart(3, '0')}`,
            ruleId: 'NX-DEP-NATIVE',
            title: `Native/C++ addon dependency detected: ${nativePkg}`,
            filePath: detectedLockfile,
            line: null,
            severity: 'requires-testing',
            riskLevel: 'High',
            autoFix: false,
            action: `Rebuild or upgrade native addon "${nativePkg}" against Node ${toMajor} ABI / N-API.`,
            source: 'https://nodejs.org/api/n-api.html',
            evidence: 'verified',
          });
        }
      } catch {
        // Non-fatal: malformed or unsupported lockfile does not abort compat scan
      }
    }
  }

  // ---- Step 3: KB-only project-level recommendations (no AST finding) ---
  // Add KB rules that have no detectRuleIds as project-level recommendations
  const kbOnlyRules = rules.filter((r) => r.detectRuleIds.length === 0);
  for (const rule of kbOnlyRules) {
    const riskLevel = scoreRisk(rule.severity, 'none');
    findings.push({
      id: `REC-${String(recId++).padStart(3, '0')}`,
      ruleId: rule.ruleId,
      title: rule.title,
      filePath: null,
      line: null,
      severity: rule.severity,
      riskLevel,
      autoFix: false,
      action: rule.action,
      source: rule.sources[0]!,
      evidence: rule.evidence,
    });
  }

  // ---- Step 4: Build summary -------------------------------------------
  const summary = { critical: 0, high: 0, medium: 0, low: 0, informational: 0, autoFixable: 0, manualOnly: 0 };
  for (const f of findings) {
    summary[riskLevelToSummaryKey(f.riskLevel)]++;
    if (f.autoFix) summary.autoFixable++;
    else summary.manualOnly++;
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    generatedAt: new Date().toISOString(),
    rules,
    findings,
    recipes: [...recipeIds],
    summary,
  };
}
