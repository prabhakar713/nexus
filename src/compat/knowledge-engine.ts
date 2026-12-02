/**
 * Version-Aware Compatibility Knowledge Engine (Phase 4 Stage 1).
 *
 * Unifies data/knowledge-base.json, detect rules (NX-R*), recipe mappings,
 * and version-transition metadata (Node 14/16/18/20/22 -> 24) into a single
 * evidence-backed queryable engine.
 */

import { planMigration, SUPPORTED_SOURCE_MAJORS, SUPPORTED_TARGET_MAJOR, type KbEntry } from '../kb/index.js';
import { ALL_RULES, type RuleMeta } from '../detect/rules.js';
import { resolveVersionTransition, type VersionTransitionAssessment } from '../intelligence/version-model.js';
import { DETECT_RULE_TO_RECIPES } from './analyzer.js';

export type AutomationStrategy =
  | 'fully-automatic'
  | 'automatic-with-approval'
  | 'assisted-manual'
  | 'manual-only';

export type RuleConfidenceLevel = 'high' | 'medium' | 'low';

export interface KnowledgeRule {
  id: string;
  sourceMajors: number[];
  targetMajor: number;
  introducedIn: number | null;
  affectedApiOrPackage: string;
  applicableFrameworkVersions: string[];
  breakingChange: string;
  detectionConditions: string;
  recommendedResolution: string;
  automationStrategy: AutomationStrategy;
  recipeIds: string[];
  detectRuleIds: string[];
  validationStrategy: string;
  officialEvidence: string;
  confidence: RuleConfidenceLevel;
  intermediateNodeRequired: boolean;
  classification: KbEntry['classification'];
}

export interface KnowledgeQueryOptions {
  fromMajor: number;
  toMajor?: number;
  framework?: string;
  automationStrategy?: AutomationStrategy;
}

export interface KnowledgeEngineReport {
  fromMajor: number;
  toMajor: number;
  transition: VersionTransitionAssessment;
  rules: KnowledgeRule[];
  summary: {
    totalRules: number;
    fullyAutomatic: number;
    automaticWithApproval: number;
    assistedManual: number;
    manualOnly: number;
    intermediateNodeRequired: boolean;
  };
}

function inferAutomationStrategy(detectRuleIds: string[], ruleMap: Map<string, RuleMeta>): {
  strategy: AutomationStrategy;
  recipeIds: string[];
  confidence: RuleConfidenceLevel;
} {
  const recipeIds = Array.from(
    new Set(detectRuleIds.flatMap((id) => DETECT_RULE_TO_RECIPES[id] ?? [])),
  );
  if (recipeIds.length > 0) {
    const hasSafe = detectRuleIds.some((id) => ruleMap.get(id)?.confidence === 'SAFE');
    return {
      strategy: hasSafe ? 'fully-automatic' : 'automatic-with-approval',
      recipeIds,
      confidence: hasSafe ? 'high' : 'medium',
    };
  }
  if (detectRuleIds.length > 0) {
    return {
      strategy: 'assisted-manual',
      recipeIds: [],
      confidence: 'medium',
    };
  }
  return {
    strategy: 'manual-only',
    recipeIds: [],
    confidence: 'medium',
  };
}

function inferFrameworks(entry: KbEntry): string[] {
  const text = `${entry.title} ${entry.action} ${entry.category}`.toLowerCase();
  const frameworks: string[] = [];
  if (/express/.test(text)) frameworks.push('express');
  if (/fastify/.test(text)) frameworks.push('fastify');
  if (/nestjs|@nestjs/.test(text)) frameworks.push('nestjs');
  if (/koa/.test(text)) frameworks.push('koa');
  if (/typescript|tsconfig|types/.test(text)) frameworks.push('typescript');
  if (/esm|commonjs|module|exports/.test(text)) frameworks.push('module-system');
  return frameworks.length > 0 ? frameworks : ['node-runtime'];
}

export class CompatibilityKnowledgeEngine {
  private readonly ruleById: Map<string, RuleMeta>;

  constructor() {
    this.ruleById = new Map(ALL_RULES.map((r) => [r.id, r]));
  }

  query(opts: KnowledgeQueryOptions): KnowledgeEngineReport {
    const toMajor = opts.toMajor ?? SUPPORTED_TARGET_MAJOR;
    const fromMajor = opts.fromMajor;
    const transition = resolveVersionTransition(fromMajor, toMajor);
    const kbPlan = planMigration(fromMajor, toMajor);
    const intermediateRequired = fromMajor <= 16 && toMajor >= 20;

    let rules: KnowledgeRule[] = kbPlan.entries.map((entry) => {
      const detectRuleIds = entry.detectRuleIds ?? [];
      const auto = inferAutomationStrategy(detectRuleIds, this.ruleById);
      const sourceMajors =
        entry.introducedIn === null
          ? [...SUPPORTED_SOURCE_MAJORS].filter((m) => m < toMajor)
          : [...SUPPORTED_SOURCE_MAJORS].filter((m) => m < entry.introducedIn! && m >= fromMajor);

      return {
        id: entry.id,
        sourceMajors: sourceMajors.length > 0 ? sourceMajors : [fromMajor],
        targetMajor: toMajor,
        introducedIn: entry.introducedIn,
        affectedApiOrPackage: entry.title,
        applicableFrameworkVersions: inferFrameworks(entry),
        breakingChange: entry.title,
        detectionConditions:
          detectRuleIds.length > 0
            ? `AST/config scan via ${detectRuleIds.join(', ')}`
            : `Runtime/behavioural advisory (${entry.introducedIn === null ? 'continuous' : `Node ${entry.introducedIn}`})`,
        recommendedResolution: entry.action,
        automationStrategy: auto.strategy,
        recipeIds: auto.recipeIds,
        detectRuleIds,
        validationStrategy:
          auto.recipeIds.length > 0
            ? 'Run targeted AST/syntax check, typecheck, and regression tests after applying recipe.'
            : 'Verify runtime behaviour on target Node 24 (and intermediate LTS hops for Node 14/16).',
        officialEvidence: entry.source || 'https://nodejs.org/en/blog/',
        confidence: auto.confidence,
        intermediateNodeRequired: intermediateRequired && (entry.introducedIn === null || entry.introducedIn <= 20),
        classification: entry.classification,
      };
    });

    if (opts.framework) {
      const fw = opts.framework.toLowerCase();
      rules = rules.filter((r) => r.applicableFrameworkVersions.includes(fw));
    }
    if (opts.automationStrategy) {
      rules = rules.filter((r) => r.automationStrategy === opts.automationStrategy);
    }

    return {
      fromMajor,
      toMajor,
      transition,
      rules,
      summary: {
        totalRules: rules.length,
        fullyAutomatic: rules.filter((r) => r.automationStrategy === 'fully-automatic').length,
        automaticWithApproval: rules.filter((r) => r.automationStrategy === 'automatic-with-approval').length,
        assistedManual: rules.filter((r) => r.automationStrategy === 'assisted-manual').length,
        manualOnly: rules.filter((r) => r.automationStrategy === 'manual-only').length,
        intermediateNodeRequired: intermediateRequired,
      },
    };
  }

  getRuleForDetectId(detectRuleId: string, fromMajor = 16, toMajor = SUPPORTED_TARGET_MAJOR): KnowledgeRule | undefined {
    return this.query({ fromMajor, toMajor }).rules.find((r) => r.detectRuleIds.includes(detectRuleId));
  }
}

let cachedEngine: CompatibilityKnowledgeEngine | null = null;
export function getCompatibilityKnowledgeEngine(): CompatibilityKnowledgeEngine {
  if (!cachedEngine) cachedEngine = new CompatibilityKnowledgeEngine();
  return cachedEngine;
}
