/**
 * Centralized Enterprise Recommendation Engine.
 *
 * Consumes findings from Project Discovery, Dependency Intelligence, Node 24
 * Compatibility KB, AST Source Detection, API Discovery, and Kafka Intelligence
 * to emit deduplicated, prioritized, evidence-backed 9-field recommendations.
 */
import type { DetectReport } from '../detect/index.js';
import type { DependencyIntelligenceReport } from '../deps/intelligence.js';
import type { EnterpriseProjectInventory } from '../enterprise/multi-service.js';
import type { MigrationPlan } from '../kb/index.js';
import { getCompatibilityKnowledgeEngine } from '../compat/knowledge-engine.js';
import { DETECT_RULE_TO_RECIPES } from '../compat/analyzer.js';
import type { InfraDbAndApiReport } from './infra-db-analyzer.js';
import type { KafkaArchitectureReport } from './kafka-analyzer.js';
import type { TsModuleReport } from './ts-module-analyzer.js';

export type RecommendationRisk = 'critical' | 'high' | 'medium' | 'low';
export type RecommendationCategory = 'runtime-api' | 'dependency' | 'framework' | 'kafka' | 'api-infra' | 'typescript-module' | 'monorepo';
export type AutomationAvailability = 'fully-automatic' | 'automatic-with-approval' | 'assisted-manual' | 'manual-only';

export interface EnterpriseRecommendation {
  id: string;
  problem: string;
  evidence: string;
  affectedFiles: string[];
  rootCause: string;
  recommendedFix: string;
  expectedImpact: string;
  riskLevel: RecommendationRisk;
  automationAvailable: boolean;
  validationMethod: string;
  category?: RecommendationCategory;
  sourceRuntime?: number;
  targetRuntime?: number;
  affectedTarget?: string;
  file?: string;
  line?: number;
  automationAvailability?: AutomationAvailability;
  validationStatus?: 'not-run' | 'validated' | 'manual-required';
  packageName?: string;
  framework?: string;
  service?: string;
}

export interface RecommendationFilters {
  criticality?: RecommendationRisk;
  package?: string;
  service?: string;
  framework?: string;
  kafka?: boolean;
  api?: boolean;
  runtime?: boolean;
  automationAvailability?: AutomationAvailability;
}

export interface EnterpriseRecommendationReport {
  schema: 1;
  fromMajor: number;
  toMajor: number;
  totalRecommendations: number;
  recommendations: EnterpriseRecommendation[];
}

const RISK_ORDER: Record<RecommendationRisk, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function buildEnterpriseRecommendations(input: {
  fromMajor: number;
  toMajor?: number;
  inventory?: EnterpriseProjectInventory;
  depsIntel?: DependencyIntelligenceReport;
  detect?: DetectReport;
  kbPlan?: MigrationPlan;
  kafka?: KafkaArchitectureReport;
  apiAndInfra?: InfraDbAndApiReport;
  tsModule?: TsModuleReport;
}): EnterpriseRecommendationReport {
  const toMajor = input.toMajor ?? 24;
  const dedup = new Map<string, EnterpriseRecommendation>();
  const kbEngine = getCompatibilityKnowledgeEngine();

  const add = (key: string, rec: Omit<EnterpriseRecommendation, 'id'>) => {
    const existing = dedup.get(key);
    if (existing) {
      const merged = new Set([...existing.affectedFiles, ...rec.affectedFiles]);
      existing.affectedFiles = [...merged].sort();
      return;
    }
    dedup.set(key, { id: `REC-${String(dedup.size + 1).padStart(3, '0')}`, ...rec });
  };

  // 1. Source AST & config findings (enriched with KB rules & recipe mapping)
  for (const f of input.detect?.findings ?? []) {
    const risk: RecommendationRisk =
      f.severity === 'must-fix' ? 'critical' : f.severity === 'requires-testing' ? 'high' : 'medium';
    const kbRule = kbEngine.getRuleForDetectId(f.ruleId, input.fromMajor, toMajor);
    const mappedRecipes = DETECT_RULE_TO_RECIPES[f.ruleId] ?? kbRule?.recipeIds ?? [];
    const hasAuto = mappedRecipes.length > 0 || f.confidence === 'SAFE';
    const autoAvail: AutomationAvailability =
      f.confidence === 'SAFE' && mappedRecipes.length > 0
        ? 'fully-automatic'
        : mappedRecipes.length > 0
          ? 'automatic-with-approval'
          : 'assisted-manual';

    add(`detect:${f.ruleId}`, {
      problem: `${f.ruleId} compatibility issue (${f.severity})`,
      evidence: kbRule ? `${f.file}:${f.line} (${f.confidence}) · ${kbRule.officialEvidence}` : `${f.file}:${f.line} (${f.confidence})`,
      affectedFiles: [f.file],
      rootCause: f.message,
      recommendedFix: kbRule?.recommendedResolution ?? f.message,
      expectedImpact: f.severity === 'must-fix' ? `Prevents runtime failure on Node ${toMajor}` : `Eliminates Node ${toMajor} deprecation/compatibility warning`,
      riskLevel: risk,
      automationAvailable: hasAuto,
      validationMethod: kbRule?.validationStrategy ?? 'Run `nexus detect`, `tsc --noEmit`, and service `npm test` on Node 24',
      category: 'runtime-api',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: f.ruleId,
      file: f.file,
      line: f.line,
      automationAvailability: autoAvail,
      validationStatus: 'not-run',
    });
  }

  // 1b. KB behavioral / runtime advisories from kbPlan not already covered by detect findings
  const coveredKbIds = new Set(
    (input.detect?.findings ?? [])
      .map((f) => kbEngine.getRuleForDetectId(f.ruleId, input.fromMajor, toMajor)?.id)
      .filter((id): id is string => Boolean(id)),
  );
  for (const entry of input.kbPlan?.entries ?? []) {
    if (coveredKbIds.has(entry.id) || (entry.detectRuleIds?.length ?? 0) > 0) continue;
    if (entry.classification !== 'must-fix') continue;
    add(`kb:${entry.id}`, {
      problem: `${entry.id}: ${entry.title}`,
      evidence: `${entry.source} (Node ${entry.introducedIn ?? 'continuous'})`,
      affectedFiles: ['.'],
      rootCause: entry.title,
      recommendedFix: entry.action,
      expectedImpact: `Prevents Node ${toMajor} runtime behavioural regression`,
      riskLevel: 'high',
      automationAvailable: false,
      validationMethod: 'Verify runtime behaviour on Node 24 (and intermediate LTS hops for Node 14/16).',
      category: 'runtime-api',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: entry.id,
      file: '.',
      line: 1,
      automationAvailability: 'manual-only',
      validationStatus: 'manual-required',
    });
  }

  // 2. Dependency Intelligence (blocking, advisories, replacements, breaking changes)
  for (const d of [
    ...(input.depsIntel?.blocking ?? []),
    ...(input.depsIntel?.noCompatibleTarget ?? []),
    ...(input.depsIntel?.breakingChanges ?? []),
    ...(input.depsIntel?.replacementRequired ?? []),
  ]) {
    const risk: RecommendationRisk = d.riskClassification ?? (d.advisoriesCount > 0 || d.isNative ? 'high' : 'medium');
    add(`dep:${d.name}`, {
      problem: `Package "${d.name}" (${d.installedVersion ?? 'unknown'}) requires migration attention`,
      evidence: d.compatibilityEvidence ?? d.reasons.join('; '),
      affectedFiles: ['package.json'],
      rootCause: d.reasons[0] ?? `Incompatible or native/deprecated package for Node ${toMajor}`,
      recommendedFix: d.suggestedRemediation ?? `Review and upgrade ${d.name}`,
      expectedImpact: d.dependencyImpact?.length ? `Impacts ${d.dependencyImpact.length} dependent package(s)` : `Ensures dependency compatibility on Node ${toMajor}`,
      riskLevel: risk,
      automationAvailable: false,
      validationMethod: 'Verify lockfile resolution (`npm ci` / `pnpm install --frozen-lockfile`) and run integration tests on Node 24',
      category: 'dependency',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: d.name,
      packageName: d.name,
      file: 'package.json',
      line: 1,
      automationAvailability: d.targetVersion ? 'automatic-with-approval' : 'manual-only',
      validationStatus: 'not-run',
    });
  }

  // 3. Kafka architecture findings
  for (const kf of input.kafka?.findings ?? []) {
    const risk: RecommendationRisk = kf.severity === 'must-fix' ? 'critical' : kf.severity === 'requires-testing' ? 'high' : 'medium';
    add(`kafka:${kf.title}`, {
      problem: kf.title,
      evidence: `${kf.file}:${kf.line} (${kf.kind})`,
      affectedFiles: [kf.file],
      rootCause: `Kafka / messaging pattern flagged (${kf.kind})`,
      recommendedFix: kf.recommendation,
      expectedImpact: 'Prevents rebalance storms, TLS failures, or dropped messages during Node 24 rollout',
      riskLevel: risk,
      automationAvailable: false,
      validationMethod: kf.kind === 'requires-runtime-broker' ? 'Verify against staging Kafka brokers' : 'Static AST re-scan + SIGTERM shutdown verification',
      category: 'kafka',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: input.kafka?.clientsDetected[0] ?? 'kafka',
      file: kf.file,
      line: kf.line,
      automationAvailability: kf.kind === 'requires-runtime-broker' ? 'manual-only' : 'assisted-manual',
      validationStatus: kf.kind === 'requires-runtime-broker' ? 'manual-required' : 'not-run',
    });
  }

  // 4. Database, Cloud SDK & API findings
  for (const df of input.apiAndInfra?.findings ?? []) {
    const risk: RecommendationRisk = df.severity === 'must-fix' ? 'critical' : df.severity === 'requires-testing' ? 'high' : 'medium';
    add(`infra:${df.category}:${df.title}`, {
      problem: df.title,
      evidence: `${df.file}:${df.line} (${df.category})`,
      affectedFiles: [df.file],
      rootCause: `Legacy ${df.category} SDK/driver usage detected`,
      recommendedFix: df.recommendation,
      expectedImpact: `Aligns ${df.category} integration with Node ${toMajor}`,
      riskLevel: risk,
      automationAvailable: false,
      validationMethod: 'Run driver/SDK integration suite against staging instance on Node 24',
      category: 'api-infra',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: df.category,
      file: df.file,
      line: df.line,
      automationAvailability: 'assisted-manual',
      validationStatus: 'not-run',
    });
  }

  // 4b. TypeScript & CJS/ESM module findings
  for (const tf of input.tsModule?.findings ?? []) {
    const risk: RecommendationRisk = tf.severity === 'must-fix' ? 'critical' : tf.severity === 'requires-testing' ? 'high' : 'medium';
    add(`ts:${tf.id}`, {
      problem: tf.title,
      evidence: tf.evidence,
      affectedFiles: [tf.file],
      rootCause: tf.title,
      recommendedFix: tf.recommendedFix,
      expectedImpact: `Aligns TypeScript & module resolution with Node ${toMajor}`,
      riskLevel: risk,
      automationAvailable: tf.automationAvailable,
      validationMethod: 'Run `tsc --noEmit` and module resolution smoke tests on Node 24',
      category: 'typescript-module',
      framework: 'typescript',
      sourceRuntime: input.fromMajor,
      targetRuntime: toMajor,
      affectedTarget: tf.id,
      file: tf.file,
      line: tf.line,
      automationAvailability: tf.automationAvailable ? 'automatic-with-approval' : 'assisted-manual',
      validationStatus: 'not-run',
    });
  }

  // 5. Monorepo / Multi-service node version alignment
  for (const comp of input.inventory?.components ?? []) {
    if (comp.currentNodeVersion && !comp.currentNodeVersion.includes(String(toMajor))) {
      add(`inv:${comp.relPath}`, {
        problem: `Component "${comp.name}" declares Node ${comp.currentNodeVersion} instead of ${toMajor}`,
        evidence: `${comp.relPath}/package.json (pm=${comp.packageManager})`,
        affectedFiles: [`${comp.relPath}/package.json`],
        rootCause: 'Declared Node runtime constraint predates Node 24',
        recommendedFix: `Stage upgrade of ${comp.name} to Node ${toMajor} across package.json, lockfile, and ${comp.infrastructureIntegrations.join('/') || 'CI'}`,
        expectedImpact: 'Aligns component runtime with target Node 24 fleet baseline',
        riskLevel: 'medium',
        automationAvailable: true,
        validationMethod: 'Run `nexus bump-runtime` preview and `nexus validate`',
        category: 'monorepo',
        service: comp.name,
        sourceRuntime: input.fromMajor,
        targetRuntime: toMajor,
        affectedTarget: comp.name,
        file: `${comp.relPath}/package.json`,
        line: 1,
        automationAvailability: 'automatic-with-approval',
        validationStatus: 'not-run',
      });
    }
  }

  const recommendations = [...dedup.values()].sort((a, b) => RISK_ORDER[a.riskLevel] - RISK_ORDER[b.riskLevel]);
  return {
    schema: 1,
    fromMajor: input.fromMajor,
    toMajor,
    totalRecommendations: recommendations.length,
    recommendations,
  };
}

export function filterRecommendations(
  report: EnterpriseRecommendationReport,
  filters: RecommendationFilters,
): EnterpriseRecommendation[] {
  return report.recommendations.filter((r) => {
    if (filters.criticality && r.riskLevel !== filters.criticality) return false;
    if (filters.package && r.packageName !== filters.package && r.affectedTarget !== filters.package) return false;
    if (filters.service && r.service !== filters.service) return false;
    if (filters.framework && r.framework !== filters.framework && !r.problem.toLowerCase().includes(filters.framework.toLowerCase())) return false;
    if (filters.kafka && r.category !== 'kafka') return false;
    if (filters.api && r.category !== 'api-infra') return false;
    if (filters.runtime && r.category !== 'runtime-api') return false;
    if (filters.automationAvailability && r.automationAvailability !== filters.automationAvailability) return false;
    return true;
  });
}
