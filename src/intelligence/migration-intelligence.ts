/**
 * Evidence-Driven, Self-Improving Migration Intelligence Engine (Task 12).
 *
 * Composes:
 *  - Versioned Knowledge Base & Rule/Recipe/Scoring/Calibration versions
 *  - Cross-Project Pattern Intelligence (requires >=2 projects before generalizing)
 *  - Deterministic Evidence-Based Recommendation Ranking with rationale
 *  - Privacy-Safe Historical Outcome Tracking & Feedback Learning Loop
 *    (developer acceptance NEVER counts as technical validation success)
 *  - Confidence Calibration (precision, recall, FPR, FNR, over/under-confidence)
 *  - AI-Assisted Explanation Layer with explicit authorization & deterministic fallback
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AiProvider } from '../ai/provider.js';
import { sanitizeUntrustedInput } from '../ai/safety.js';
import type { Confidence } from '../core/confidence.js';
import { redactSecrets } from '../core/egress.js';
import { loadKnowledgeBase, type KbEntry } from '../kb/index.js';
import { DEFAULT_SCORING_WEIGHTS } from '../reporting/intelligence-report.js';

export interface IntelligenceVersionManifest {
  knowledgeBaseVersion: string;
  ruleVersion: string;
  recipeVersion: string;
  scoringModelVersion: string;
  recommendationModelVersion: string;
  calibrationModelVersion: string;
}

export const INTELLIGENCE_VERSIONS: IntelligenceVersionManifest = {
  knowledgeBaseVersion: '2026.12.0',
  ruleVersion: '2.0.0',
  recipeVersion: '1.2.0',
  scoringModelVersion: DEFAULT_SCORING_WEIGHTS.version,
  recommendationModelVersion: '1.0.0',
  calibrationModelVersion: '1.0.0',
};

export function compareKnowledgeVersions(
  a: IntelligenceVersionManifest,
  b: IntelligenceVersionManifest,
): Array<{ field: keyof IntelligenceVersionManifest; previous: string; current: string; changed: boolean }> {
  const keys = Object.keys(a) as Array<keyof IntelligenceVersionManifest>;
  return keys.map((field) => ({
    field,
    previous: a[field],
    current: b[field],
    changed: a[field] !== b[field],
  }));
}

export interface VersionedKbEntry extends KbEntry {
  knowledgeVersion: string;
  relatedRecipes: string[];
  validationStrategy: string;
}

export function queryVersionedKnowledgeBase(opts: {
  fromMajor?: number;
  toMajor?: number;
  category?: string;
} = {}): { version: string; entries: VersionedKbEntry[] } {
  const kb = loadKnowledgeBase();
  const filtered = kb.entries.filter((e) => {
    if (opts.category && e.category !== opts.category) return false;
    if (opts.fromMajor !== undefined && opts.toMajor !== undefined && e.introducedIn !== null) {
      return e.introducedIn > opts.fromMajor && e.introducedIn <= opts.toMajor;
    }
    return true;
  });

  return {
    version: INTELLIGENCE_VERSIONS.knowledgeBaseVersion,
    entries: filtered.map((e) => ({
      ...e,
      knowledgeVersion: INTELLIGENCE_VERSIONS.knowledgeBaseVersion,
      relatedRecipes: e.detectRuleIds,
      validationStrategy: e.classification === 'must-fix' ? 'unit-tests + target-runtime-execution' : 'unit-tests',
    })),
  };
}

export type FeedbackEventKind =
  | 'developer-accepted'
  | 'developer-rejected'
  | 'transformation-completed'
  | 'validation-passed'
  | 'validation-failed'
  | 'rollback-performed'
  | 'outcome-unknown';

export interface MigrationOutcomeRecord {
  outcomeId: string;
  projectHash: string;
  recordedAt: string;
  fromMajor: number;
  toMajor: number;
  findingsCount: number;
  recommendedFixIds: string[];
  appliedRecipes: string[];
  dependencyChanges: string[];
  feedbackKind: FeedbackEventKind;
  validationOutcome: 'passed' | 'failed' | 'not-run' | 'inconclusive';
  regressionsDetected: number;
  rollbackPerformed: boolean;
  versions: IntelligenceVersionManifest;
}

export interface RecipeEffectivenessStats {
  recipeId: string;
  acceptedCount: number;
  rejectedCount: number;
  validatedPassCount: number;
  validatedFailCount: number;
  rollbackCount: number;
  technicalSuccessRate: number;
}

export function anonymizeProjectId(projectDir: string): string {
  return createHash('sha256').update(path.resolve(projectDir)).digest('hex').slice(0, 16);
}

export class MigrationOutcomeStore {
  private records: MigrationOutcomeRecord[] = [];
  private readonly filePath?: string;

  constructor(filePath?: string) {
    this.filePath = filePath;
    if (filePath && existsSync(filePath)) {
      try {
        this.records = JSON.parse(readFileSync(filePath, 'utf8')) as MigrationOutcomeRecord[];
      } catch {
        this.records = [];
      }
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.records, null, 2) + '\n');
  }

  recordOutcome(input: Omit<MigrationOutcomeRecord, 'outcomeId' | 'recordedAt' | 'versions'>): MigrationOutcomeRecord {
    const rec: MigrationOutcomeRecord = {
      ...input,
      outcomeId: 'OUT-' + createHash('sha256').update(`${input.projectHash}|${Date.now()}|${this.records.length}`).digest('hex').slice(0, 12),
      recordedAt: new Date().toISOString(),
      versions: { ...INTELLIGENCE_VERSIONS },
    };
    this.records.push(rec);
    this.persist();
    return rec;
  }

  getRecords(): readonly MigrationOutcomeRecord[] {
    return this.records;
  }

  /** Delete all records for a project hash (privacy / GDPR control). */
  deleteByProjectHash(projectHash: string): number {
    const before = this.records.length;
    this.records = this.records.filter((r) => r.projectHash !== projectHash);
    this.persist();
    return before - this.records.length;
  }

  /** Retention policy: prune records older than `maxAgeDays`. */
  pruneExpired(maxAgeDays: number, nowMs = Date.now()): number {
    const cutoff = nowMs - Math.max(0, maxAgeDays) * 86_400_000;
    const before = this.records.length;
    this.records = this.records.filter((r) => new Date(r.recordedAt).getTime() >= cutoff);
    this.persist();
    return before - this.records.length;
  }

  /**
   * Compute historical effectiveness per recipe.
   * Strictly separates developer acceptance from technical validation success!
   */
  getRecipeEffectiveness(): Record<string, RecipeEffectivenessStats> {
    const map = new Map<string, RecipeEffectivenessStats>();
    const ensure = (id: string): RecipeEffectivenessStats => {
      let s = map.get(id);
      if (!s) {
        s = { recipeId: id, acceptedCount: 0, rejectedCount: 0, validatedPassCount: 0, validatedFailCount: 0, rollbackCount: 0, technicalSuccessRate: 0 };
        map.set(id, s);
      }
      return s;
    };

    for (const r of this.records) {
      const ids = r.appliedRecipes.length > 0 ? r.appliedRecipes : r.recommendedFixIds;
      for (const id of ids) {
        const s = ensure(id);
        if (r.feedbackKind === 'developer-accepted') s.acceptedCount++;
        if (r.feedbackKind === 'developer-rejected') s.rejectedCount++;
        if (r.feedbackKind === 'validation-passed' || r.validationOutcome === 'passed') s.validatedPassCount++;
        if (r.feedbackKind === 'validation-failed' || r.validationOutcome === 'failed') s.validatedFailCount++;
        if (r.feedbackKind === 'rollback-performed' || r.rollbackPerformed) s.rollbackCount++;
      }
    }

    for (const s of map.values()) {
      const denom = s.validatedPassCount + s.validatedFailCount + s.rollbackCount;
      s.technicalSuccessRate = denom === 0 ? 0 : Math.round((s.validatedPassCount / denom) * 10000) / 100;
    }

    return Object.fromEntries(map.entries());
  }
}

export interface CrossProjectPattern {
  patternId: string;
  technology: string;
  detectionCondition: string;
  transitions: string[];
  recommendedRemediation: string;
  knownLimitations: string[];
  observedProjects: number;
  validatedSuccesses: number;
  validatedFailures: number;
  status: 'candidate-single-project' | 'verified-cross-project';
}

export class CrossProjectPatternStore {
  private readonly patterns = new Map<string, { pattern: CrossProjectPattern; projects: Set<string> }>();

  observe(input: {
    patternId: string;
    technology: string;
    detectionCondition: string;
    transition: string;
    recommendedRemediation: string;
    knownLimitations?: string[];
    projectHash: string;
    validatedSuccess?: boolean;
    validatedFailure?: boolean;
  }): CrossProjectPattern {
    let entry = this.patterns.get(input.patternId);
    if (!entry) {
      entry = {
        projects: new Set<string>(),
        pattern: {
          patternId: input.patternId,
          technology: input.technology,
          detectionCondition: input.detectionCondition,
          transitions: [input.transition],
          recommendedRemediation: input.recommendedRemediation,
          knownLimitations: input.knownLimitations ?? [],
          observedProjects: 0,
          validatedSuccesses: 0,
          validatedFailures: 0,
          status: 'candidate-single-project',
        },
      };
      this.patterns.set(input.patternId, entry);
    }

    entry.projects.add(input.projectHash);
    if (!entry.pattern.transitions.includes(input.transition)) {
      entry.pattern.transitions.push(input.transition);
    }
    if (input.validatedSuccess) entry.pattern.validatedSuccesses++;
    if (input.validatedFailure) entry.pattern.validatedFailures++;
    entry.pattern.observedProjects = entry.projects.size;
    // Never generalize from a single project without sufficient cross-project evidence
    entry.pattern.status =
      entry.projects.size >= 2 && entry.pattern.validatedSuccesses >= 1
        ? 'verified-cross-project'
        : 'candidate-single-project';
    return entry.pattern;
  }

  listPatterns(): CrossProjectPattern[] {
    return [...this.patterns.values()].map((v) => v.pattern);
  }
}

export interface RankableRecommendation {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  confidence: Confidence;
  recipeId?: string;
  complexity: 'low' | 'medium' | 'high';
  sideEffectRisk: 'low' | 'medium' | 'high';
  evidenceCount: number;
}

export interface RankedRecommendation extends RankableRecommendation {
  score: number;
  whySelected: string;
  whyAlternativesNotPreferred: string;
}

const SEV_POINTS: Record<RankableRecommendation['severity'], number> = {
  critical: 40,
  high: 30,
  medium: 20,
  low: 10,
};
const CONF_POINTS: Record<Confidence, number> = { SAFE: 25, REVIEW: 12, UNPROVEN: 5 };
const COMPLEXITY_PENALTY: Record<'low' | 'medium' | 'high', number> = { low: 0, medium: 5, high: 12 };

export function rankRecommendationsWithRationale(
  candidates: RankableRecommendation[],
  effectiveness: Record<string, RecipeEffectivenessStats> = {},
): RankedRecommendation[] {
  const scored = candidates.map((c) => {
    const hist = c.recipeId ? effectiveness[c.recipeId] : undefined;
    const histBonus = hist && hist.validatedPassCount + hist.validatedFailCount > 0 ? (hist.technicalSuccessRate / 100) * 20 : 0;
    const recipeBonus = c.recipeId ? 10 : 0;
    const score = Math.round(
      (SEV_POINTS[c.severity] + CONF_POINTS[c.confidence] + recipeBonus + histBonus + Math.min(10, c.evidenceCount * 2)
        - COMPLEXITY_PENALTY[c.complexity]
        - COMPLEXITY_PENALTY[c.sideEffectRisk]) * 100,
    ) / 100;

    return {
      ...c,
      score,
      whySelected: `Severity=${c.severity}, Confidence=${c.confidence}, Recipe=${c.recipeId ?? 'manual'}, HistoricalValidationRate=${hist ? `${hist.technicalSuccessRate}%` : 'none'}.`,
      whyAlternativesNotPreferred: '',
    };
  });

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const top = scored[0];
  for (let i = 0; i < scored.length; i++) {
    scored[i].whyAlternativesNotPreferred =
      i === 0
        ? scored.length > 1
          ? `Outranked ${scored.length - 1} lower-scoring candidate(s) (next score: ${scored[1].score}).`
          : 'Single highest-priority recommendation.'
        : `Ranked below ${top.id} (score ${top.score} vs ${scored[i].score}) due to lower severity/confidence or higher complexity.`;
  }
  return scored;
}

export interface CalibrationObservation {
  predictedConfidence: Confidence;
  predictedIssue: boolean;
  actualIssue: boolean;
  developerAccepted: boolean;
  validationPassed: boolean;
}

export interface ConfidenceCalibrationReport {
  modelVersion: string;
  sampleSize: number;
  precision: number;
  recall: number;
  falsePositiveRate: number;
  falseNegativeRate: number;
  acceptanceRate: number;
  validationSuccessRate: number;
  byConfidence: Record<Confidence, { count: number; accuracy: number; diagnosis: 'well-calibrated' | 'overstates-reliability' | 'understates-reliability' | 'insufficient-data' }>;
}

export function calibrateConfidence(observations: CalibrationObservation[]): ConfidenceCalibrationReport {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let accepted = 0;
  let valPassed = 0;

  const tiers: Record<Confidence, { total: number; correct: number }> = {
    SAFE: { total: 0, correct: 0 },
    REVIEW: { total: 0, correct: 0 },
    UNPROVEN: { total: 0, correct: 0 },
  };

  for (const o of observations) {
    if (o.predictedIssue && o.actualIssue) tp++;
    else if (o.predictedIssue && !o.actualIssue) fp++;
    else if (!o.predictedIssue && o.actualIssue) fn++;
    else tn++;

    if (o.developerAccepted) accepted++;
    if (o.validationPassed) valPassed++;

    tiers[o.predictedConfidence].total++;
    if (o.predictedIssue === o.actualIssue) tiers[o.predictedConfidence].correct++;
  }

  const pct = (num: number, den: number): number => (den === 0 ? 0 : Math.round((num / den) * 10000) / 100);
  const diagnose = (tier: Confidence): ConfidenceCalibrationReport['byConfidence'][Confidence] => {
    const t = tiers[tier];
    if (t.total === 0) return { count: 0, accuracy: 0, diagnosis: 'insufficient-data' };
    const acc = pct(t.correct, t.total);
    if (tier === 'SAFE' && acc < 85) return { count: t.total, accuracy: acc, diagnosis: 'overstates-reliability' };
    if (tier === 'UNPROVEN' && acc > 85) return { count: t.total, accuracy: acc, diagnosis: 'understates-reliability' };
    return { count: t.total, accuracy: acc, diagnosis: 'well-calibrated' };
  };

  const n = observations.length;
  return {
    modelVersion: INTELLIGENCE_VERSIONS.calibrationModelVersion,
    sampleSize: n,
    precision: pct(tp, tp + fp),
    recall: pct(tp, tp + fn),
    falsePositiveRate: pct(fp, fp + tn),
    falseNegativeRate: pct(fn, fn + tp),
    acceptanceRate: pct(accepted, n),
    validationSuccessRate: pct(valPassed, n),
    byConfidence: {
      SAFE: diagnose('SAFE'),
      REVIEW: diagnose('REVIEW'),
      UNPROVEN: diagnose('UNPROVEN'),
    },
  };
}

export interface AiAssistedExplanation {
  mode: 'deterministic-fallback' | 'ai-assisted';
  suggestionOnly: true;
  explanation: string;
  versions: IntelligenceVersionManifest;
}

export async function explainFindingSafely(
  findingSummary: string,
  opts: { allowExternalAi?: boolean; provider?: AiProvider } = {},
): Promise<AiAssistedExplanation> {
  const safeSummary = redactSecrets(sanitizeUntrustedInput(findingSummary).sanitized);
  if (opts.allowExternalAi && opts.provider?.available) {
    try {
      const res = await opts.provider.complete(
        'Explain this Node.js migration finding concisely without inventing documentation URLs.',
        safeSummary,
      );
      if (res?.text) {
        return {
          mode: 'ai-assisted',
          suggestionOnly: true,
          explanation: redactSecrets(res.text),
          versions: INTELLIGENCE_VERSIONS,
        };
      }
    } catch {
      // Deterministic fallback
    }
  }
  return {
    mode: 'deterministic-fallback',
    suggestionOnly: true,
    explanation: `Deterministic summary: ${safeSummary}. Verify with unit tests and isolated target runtime validation.`,
    versions: INTELLIGENCE_VERSIONS,
  };
}

export function buildIntelligenceDashboardSummary(
  outcomes: MigrationOutcomeStore,
  patterns: CrossProjectPatternStore,
) {
  const records = outcomes.getRecords();
  const effectiveness = outcomes.getRecipeEffectiveness();
  return {
    versions: INTELLIGENCE_VERSIONS,
    totalRecordedMigrations: records.length,
    validatedPasses: records.filter((r) => r.validationOutcome === 'passed').length,
    validatedFailures: records.filter((r) => r.validationOutcome === 'failed').length,
    rollbacks: records.filter((r) => r.rollbackPerformed).length,
    recipeEffectiveness: Object.values(effectiveness),
    crossProjectPatterns: patterns.listPatterns(),
  };
}
