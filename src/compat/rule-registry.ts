/**
 * Structured Compatibility Rule Registry (Task 3).
 *
 * Separates declarative rule definitions from scanner/detector execution
 * so new rules can be registered without modifying central scanner code.
 */

import { ALL_RULES, type RuleMeta, type Severity } from '../detect/rules.js';
import { loadKnowledgeBase, type KbEntry } from '../kb/index.js';
import { DETECT_RULE_TO_RECIPES } from './analyzer.js';

export type DetectionStrategy = 'ast' | 'semantic' | 'config' | 'dependency' | 'native' | 'runtime';
export type RuleDomain = 'api' | 'runtime' | 'dependency' | 'native' | 'os' | 'build-tool' | 'container';

export interface CompatibilityRuleV2 {
  ruleId: string;
  ruleName: string;
  sourceMajor: number;
  targetMajor: number;
  domain: RuleDomain;
  severity: Severity | 'error' | 'warning' | 'info';
  strategy: DetectionStrategy;
  matchConditions: Record<string, unknown>;
  explanation: string;
  evidence: {
    level: 'empirical-verified' | 'documented' | 'registry-metadata' | 'second-hand';
    source: string;
  };
  suggestedFix: string;
  autoFixAvailable: boolean;
  recipeIds: string[];
  confidenceScore: number;
  documentationUrl: string;
  validationRequirements: Array<'reparse' | 'typecheck' | 'unit-tests' | 'runtime-smoke' | 'native-build'>;
}

const OPT_IN_RECIPE_MAP: Record<string, string[]> = {
  'NX-R008': ['nexus.util-log-to-console-log'],
  'NX-R014': ['nexus.fs-rmdir-recursive'],
};

function confidenceToScore(c: RuleMeta['confidence']): number {
  if (c === 'SAFE') return 0.95;
  if (c === 'REVIEW') return 0.65;
  return 0.4;
}

function inferDomain(rule: RuleMeta): RuleDomain {
  if (rule.id === 'NX-R052') return 'build-tool';
  if (rule.id === 'NX-R056' || rule.id === 'NX-R048') return 'runtime';
  if (rule.id.startsWith('NX-R04') || rule.id === 'NX-R036') return 'container';
  return 'api';
}

function inferStrategy(rule: RuleMeta): DetectionStrategy {
  if (rule.id === 'NX-R046' || rule.id === 'NX-R052' || rule.id === 'NX-R056') return 'config';
  if (rule.id === 'NX-R001' || rule.id === 'NX-R003' || rule.id === 'NX-R006' || rule.id === 'NX-R011' || rule.id === 'NX-R012') {
    return 'semantic';
  }
  return 'ast';
}

export class CompatRuleRegistry {
  private readonly rules = new Map<string, CompatibilityRuleV2>();

  registerRule(rule: CompatibilityRuleV2): void {
    this.rules.set(rule.ruleId, rule);
  }

  getRule(ruleId: string): CompatibilityRuleV2 | undefined {
    return this.rules.get(ruleId);
  }

  listRules(filter?: { domain?: RuleDomain; strategy?: DetectionStrategy }): CompatibilityRuleV2[] {
    const all = [...this.rules.values()];
    if (!filter) return all;
    return all.filter((r) =>
      (filter.domain ? r.domain === filter.domain : true) &&
      (filter.strategy ? r.strategy === filter.strategy : true),
    );
  }

  getRulesForTransition(fromMajor: number, toMajor: number): CompatibilityRuleV2[] {
    return [...this.rules.values()].filter(
      (r) => r.targetMajor > fromMajor && r.targetMajor <= toMajor,
    );
  }
}

export function createDefaultCompatRegistry(): CompatRuleRegistry {
  const registry = new CompatRuleRegistry();
  const kb = loadKnowledgeBase();
  const kbByDetectId = new Map<string, KbEntry>();
  for (const entry of kb.entries) {
    for (const rid of entry.detectRuleIds) {
      if (!kbByDetectId.has(rid)) kbByDetectId.set(rid, entry);
    }
  }

  for (const rule of ALL_RULES) {
    const kbEntry = kbByDetectId.get(rule.id);
    const recipes = [
      ...(DETECT_RULE_TO_RECIPES[rule.id] ?? []),
      ...(OPT_IN_RECIPE_MAP[rule.id] ?? []),
    ];
    const uniqueRecipes = [...new Set(recipes)];
    const domain = inferDomain(rule);
    const strategy = inferStrategy(rule);
    registry.registerRule({
      ruleId: rule.id,
      ruleName: rule.message,
      sourceMajor: Math.max(14, rule.sinceMajor - 2),
      targetMajor: rule.sinceMajor,
      domain,
      severity: rule.severity,
      strategy,
      matchConditions: {
        sinceMajor: rule.sinceMajor,
        limitations: rule.limitations,
      },
      explanation: kbEntry?.title ?? rule.message,
      evidence: {
        level: kbEntry?.evidence === 'second-hand' ? 'second-hand' : 'documented',
        source: kbEntry?.source ?? rule.source,
      },
      suggestedFix: kbEntry?.action ?? `Review ${rule.id} for Node ${rule.sinceMajor}+ compatibility.`,
      autoFixAvailable: uniqueRecipes.length > 0,
      recipeIds: uniqueRecipes,
      confidenceScore: confidenceToScore(rule.confidence),
      documentationUrl: kbEntry?.source ?? rule.source,
      validationRequirements: uniqueRecipes.length > 0 ? ['reparse', 'unit-tests'] : ['unit-tests', 'runtime-smoke'],
    });
  }

  // Built-in structural rules for dependency, native, and runtime-conflict intelligence
  registry.registerRule({
    ruleId: 'NX-COMP-VERSION-CONFLICT',
    ruleName: 'Conflicting Node.js runtime declarations',
    sourceMajor: 14,
    targetMajor: 24,
    domain: 'runtime',
    severity: 'warning',
    strategy: 'config',
    matchConditions: { distinctMajorsGt: 1 },
    explanation: 'Multiple manifests or infrastructure files declare conflicting Node.js majors.',
    evidence: { level: 'documented', source: 'https://nodejs.org/en/about/previous-releases' },
    suggestedFix: 'Align package.json engines.node, .nvmrc, Dockerfile, CI, and Serverless runtimes to a single target major.',
    autoFixAvailable: false,
    recipeIds: [],
    confidenceScore: 0.9,
    documentationUrl: 'https://nodejs.org/en/about/previous-releases',
    validationRequirements: ['runtime-smoke'],
  });

  registry.registerRule({
    ruleId: 'NX-COMP-DEP-ENGINE',
    ruleName: 'Dependency engines.node or compat incompatibility',
    sourceMajor: 14,
    targetMajor: 24,
    domain: 'dependency',
    severity: 'error',
    strategy: 'dependency',
    matchConditions: { engineMismatchOrBroken: true },
    explanation: 'A direct or transitive dependency restricts engines.node or is marked incompatible with the target Node.js major.',
    evidence: { level: 'registry-metadata', source: 'data/dependency-compat.json' },
    suggestedFix: 'Upgrade or replace the incompatible package after verifying target Node.js support.',
    autoFixAvailable: false,
    recipeIds: [],
    confidenceScore: 0.85,
    documentationUrl: 'https://docs.npmjs.com/cli/v10/configuring-npm/package-json#engines',
    validationRequirements: ['unit-tests', 'native-build'],
  });

  registry.registerRule({
    ruleId: 'NX-COMP-NATIVE-ABI',
    ruleName: 'Native addon / V8 ABI rebuild risk',
    sourceMajor: 14,
    targetMajor: 24,
    domain: 'native',
    severity: 'warning',
    strategy: 'native',
    matchConditions: { nativeAddonDetected: true },
    explanation: 'Packages with native C/C++ bindings or install scripts require ABI compatibility or recompilation for the target Node.js major.',
    evidence: { level: 'documented', source: 'https://nodejs.org/api/n-api.html' },
    suggestedFix: 'Verify N-API support or rebuild/upgrade the native dependency on the target Node.js runtime.',
    autoFixAvailable: false,
    recipeIds: [],
    confidenceScore: 0.8,
    documentationUrl: 'https://nodejs.org/api/n-api.html',
    validationRequirements: ['native-build', 'runtime-smoke'],
  });

  return registry;
}

export const DEFAULT_COMPAT_REGISTRY = createDefaultCompatRegistry();
