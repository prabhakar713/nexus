import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  anonymizeProjectId,
  buildIntelligenceDashboardSummary,
  calibrateConfidence,
  compareKnowledgeVersions,
  CrossProjectPatternStore,
  explainFindingSafely,
  INTELLIGENCE_VERSIONS,
  MigrationOutcomeStore,
  queryVersionedKnowledgeBase,
  rankRecommendationsWithRationale,
} from '../src/intelligence/migration-intelligence.js';
import type { AiProvider } from '../src/ai/provider.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Evidence-Driven, Self-Improving Migration Intelligence Engine (Task 12)', () => {
  it('queries versioned knowledge base entries and compares knowledge versions', () => {
    const kb = queryVersionedKnowledgeBase({ fromMajor: 16, toMajor: 24 });
    expect(kb.version).toBe(INTELLIGENCE_VERSIONS.knowledgeBaseVersion);
    expect(kb.entries.length).toBeGreaterThan(0);
    expect(kb.entries[0].knowledgeVersion).toBe(INTELLIGENCE_VERSIONS.knowledgeBaseVersion);

    const diff = compareKnowledgeVersions(
      INTELLIGENCE_VERSIONS,
      { ...INTELLIGENCE_VERSIONS, ruleVersion: '2.1.0' },
    );
    expect(diff.find((d) => d.field === 'ruleVersion')?.changed).toBe(true);
    expect(diff.find((d) => d.field === 'scoringModelVersion')?.changed).toBe(false);
  });

  it('requires cross-project evidence (>=2 projects + validated success) before promoting patterns', () => {
    const store = new CrossProjectPatternStore();
    const p1 = store.observe({
      patternId: 'PAT-PROCESS-ASSERT',
      technology: 'node:assert',
      detectionCondition: 'process.assert(...) usage',
      transition: '16->24',
      recommendedRemediation: 'nexus.process-assert',
      projectHash: anonymizeProjectId('/repo-a'),
      validatedSuccess: true,
    });
    expect(p1.status).toBe('candidate-single-project');

    const p2 = store.observe({
      patternId: 'PAT-PROCESS-ASSERT',
      technology: 'node:assert',
      detectionCondition: 'process.assert(...) usage',
      transition: '18->24',
      recommendedRemediation: 'nexus.process-assert',
      projectHash: anonymizeProjectId('/repo-b'),
      validatedSuccess: true,
    });
    expect(p2.observedProjects).toBe(2);
    expect(p2.status).toBe('verified-cross-project');
  });

  it('tracks anonymized outcomes, separates acceptance from validation success, and enforces retention/deletion', () => {
    const dir = makeTmp('nx-intel-out-');
    const store = new MigrationOutcomeStore(path.join(dir, 'outcomes.json'));
    const hA = anonymizeProjectId('/private/repo-alpha');
    const hB = anonymizeProjectId('/private/repo-beta');

    // Developer accepted, but validation NOT run -> must NOT count as technical success!
    store.recordOutcome({
      projectHash: hA,
      fromMajor: 16,
      toMajor: 24,
      findingsCount: 2,
      recommendedFixIds: ['nexus.process-assert'],
      appliedRecipes: ['nexus.process-assert'],
      dependencyChanges: [],
      feedbackKind: 'developer-accepted',
      validationOutcome: 'not-run',
      regressionsDetected: 0,
      rollbackPerformed: false,
    });

    let eff = store.getRecipeEffectiveness()['nexus.process-assert'];
    expect(eff.acceptedCount).toBe(1);
    expect(eff.validatedPassCount).toBe(0);
    expect(eff.technicalSuccessRate).toBe(0);

    // Validated pass updates technicalSuccessRate
    store.recordOutcome({
      projectHash: hB,
      fromMajor: 16,
      toMajor: 24,
      findingsCount: 2,
      recommendedFixIds: ['nexus.process-assert'],
      appliedRecipes: ['nexus.process-assert'],
      dependencyChanges: [],
      feedbackKind: 'validation-passed',
      validationOutcome: 'passed',
      regressionsDetected: 0,
      rollbackPerformed: false,
    });

    eff = store.getRecipeEffectiveness()['nexus.process-assert'];
    expect(eff.validatedPassCount).toBe(1);
    expect(eff.technicalSuccessRate).toBe(100);

    // Privacy deletion & retention pruning
    expect(store.deleteByProjectHash(hA)).toBe(1);
    expect(store.getRecords()).toHaveLength(1);
    expect(store.pruneExpired(0, Date.now() + 1000)).toBe(1);
    expect(store.getRecords()).toHaveLength(0);
  });

  it('ranks recommendations deterministically with explicit selection and alternative rationale', () => {
    const ranked = rankRecommendationsWithRationale(
      [
        { id: 'rec-manual', title: 'Manual HTTP timeout', severity: 'high', confidence: 'REVIEW', complexity: 'high', sideEffectRisk: 'medium', evidenceCount: 1 },
        { id: 'rec-assert', title: 'process.assert -> assert.ok', severity: 'critical', confidence: 'SAFE', recipeId: 'nexus.process-assert', complexity: 'low', sideEffectRisk: 'low', evidenceCount: 3 },
      ],
      { 'nexus.process-assert': { recipeId: 'nexus.process-assert', acceptedCount: 2, rejectedCount: 0, validatedPassCount: 2, validatedFailCount: 0, rollbackCount: 0, technicalSuccessRate: 100 } },
    );
    expect(ranked[0].id).toBe('rec-assert');
    expect(ranked[0].whySelected).toContain('HistoricalValidationRate=100%');
    expect(ranked[1].whyAlternativesNotPreferred).toContain('Ranked below rec-assert');
  });

  it('calibrates confidence, provides deterministic AI fallback, and builds real dashboard summaries', async () => {
    const cal = calibrateConfidence([
      { predictedConfidence: 'SAFE', predictedIssue: true, actualIssue: true, developerAccepted: true, validationPassed: true },
      { predictedConfidence: 'SAFE', predictedIssue: true, actualIssue: false, developerAccepted: false, validationPassed: false },
    ]);
    expect(cal.precision).toBe(50);
    expect(cal.byConfidence.SAFE.diagnosis).toBe('overstates-reliability');

    // AI unavailable or unauthorized -> deterministic fallback
    const noAi = await explainFindingSafely('NX-R006 process.assert removed token=ghp_secretTokenValue12345678', { allowExternalAi: false });
    expect(noAi.mode).toBe('deterministic-fallback');
    expect(noAi.suggestionOnly).toBe(true);
    expect(noAi.explanation).not.toContain('ghp_secretTokenValue12345678');

    const mockAi: AiProvider = {
      kind: 'openai',
      available: true,
      config: { kind: 'openai', model: 'mock', timeoutMs: 5000, maxRetries: 0, maxTokens: 256, maxCostUsd: 0.01, privacyMode: 'strict' },
      async complete() {
        return { text: 'Replace process.assert with node:assert ok().', model: 'mock', tokensUsed: 12, estimatedCostUsd: 0 };
      },
    };
    const withAi = await explainFindingSafely('NX-R006 process.assert', { allowExternalAi: true, provider: mockAi });
    expect(withAi.mode).toBe('ai-assisted');
    expect(withAi.suggestionOnly).toBe(true);

    const dash = buildIntelligenceDashboardSummary(new MigrationOutcomeStore(), new CrossProjectPatternStore());
    expect(dash.versions.knowledgeBaseVersion).toBe(INTELLIGENCE_VERSIONS.knowledgeBaseVersion);
  });
});
