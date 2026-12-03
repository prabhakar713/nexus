import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ENTERPRISE_POLICY_RULES, evaluateMigrationPolicies } from '../src/enterprise/policy-engine.js';
import { evaluateFactorizedMigrationRisk } from '../src/enterprise/risk-gates.js';
import { MigrationKnowledgeEngine } from '../src/ai/knowledge-engine.js';
import { askMigrationCopilot } from '../src/ai/copilot.js';
import { createAiProvider } from '../src/ai/provider.js';
import { RecipeGovernanceRegistry } from '../src/recipes/governance.js';
import { MigrationAuditLogger } from '../src/enterprise/observability.js';
import { startNexusServer } from '../src/api/server.js';

describe('Phase 4: Enterprise Migration Intelligence, Governance & Self-Improving Platform', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p4-ent-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('evaluates enterprise policies across production, banking, license, risk, and auto-deploy gates', () => {
    const blocked = evaluateMigrationPolicies(DEFAULT_ENTERPRISE_POLICY_RULES, {
      environment: 'production',
      targetNodeMajor: 24,
      isBankingService: true,
      riskScore: 80,
      highRiskChangesCount: 2,
      testsPassed: false,
      detectedLicenses: ['GPL-3.0'],
      autoDeployRequested: true,
      productionDeployAuthorized: false,
    });
    expect(blocked.passed).toBe(false);
    expect(blocked.blocked).toBe(true);
    expect(blocked.requiresApproval).toBe(true);
    expect([...new Set(blocked.violations.map((v) => v.ruleId))]).toEqual(['POL-001', 'POL-002', 'POL-003', 'POL-004', 'POL-005']);

    const allowed = evaluateMigrationPolicies(DEFAULT_ENTERPRISE_POLICY_RULES, {
      environment: 'production',
      targetNodeMajor: 24,
      isBankingService: true,
      riskScore: 30,
      highRiskChangesCount: 0,
      testsPassed: true,
      detectedLicenses: ['MIT'],
      manualApprovalGranted: true,
      autoDeployRequested: true,
      productionDeployAuthorized: true,
    });
    expect(allowed.passed).toBe(true);
    expect(allowed.violations).toHaveLength(0);
  });

  it('computes transparent factorized migration risk with explanations and required approvals', () => {
    const risk = evaluateFactorizedMigrationRisk({
      fromMajor: 16,
      toMajor: 24,
      breakingApiCount: 3,
      deprecatedApiCount: 2,
      incompatibleDepsCount: 1,
      nativeAddonsCount: 1,
      securityFindingsCount: 1,
      hasAuthOrDbIntegration: true,
      hasTests: false,
      historicalFailureCount: 1,
      affectedModules: ['src/auth.ts', 'src/db.ts'],
    });
    expect(risk.overallScore).toBeGreaterThanOrEqual(75);
    expect(risk.riskCategory).toBe('Critical');
    expect(risk.factors).toHaveLength(5);
    expect(risk.requiredApprovals).toContain('security-reviewer');
    expect(risk.requiredApprovals).toContain('approver');
    expect(risk.manualInterventionRequired).toBe(true);
  });

  it('persists AI/community KB suggestions separately and enforces 7-stage continuous release gates', () => {
    const dir = makeTmp();
    const storeFile = path.join(dir, 'kb-suggestions.json');
    const kb1 = new MigrationKnowledgeEngine();
    const initialVerified = kb1.getVerifiedCount();

    const sug = kb1.addAiSuggestion({
      id: 'AI-SUG-1',
      sourceVersion: 18,
      targetVersion: 24,
      affectedPackageOrApi: 'url',
      problemDescription: 'Custom URL pattern hint',
      recommendedSolution: 'Use WHATWG URL',
      officialReference: 'https://nodejs.org/api/url.html',
      confidence: 'medium',
      applicableConditions: ['ESM'],
      verificationTests: ['test/url.test.ts'],
    });
    kb1.saveSuggestions(storeFile);

    const kb2 = new MigrationKnowledgeEngine();
    expect(kb2.loadSuggestions(storeFile)).toBe(1);
    expect(kb2.getVerifiedCount()).toBe(initialVerified);

    const prop = { id: 'KUP-1', stage: 'DISCOVERY' as const, record: sug, fixturePassed: false };
    expect(() => kb2.advanceKnowledgeProposal(prop, 'APPROVAL', 'steward')).toThrow(/before FIXTURE_TESTING/);
    const tested = { ...prop, stage: 'FIXTURE_TESTING' as const, fixturePassed: true };
    const released = kb2.advanceKnowledgeProposal(tested, 'RELEASE', 'steward');
    expect(released.stage).toBe('RELEASE');
    expect(kb2.getVerifiedCount()).toBe(initialVerified + 1);
  });

  it('enforces 5-stage controlled recipe governance (suggested -> experimental -> validated -> approved -> deprecated)', () => {
    const reg = new RecipeGovernanceRegistry();
    reg.propose({
      id: 'corp.safe-buffer',
      version: '0.1.0',
      description: 'Migrate custom buffer wrapper',
      sourceProvenance: 'ai-suggested',
      confidence: 0.9,
    });
    reg.promoteToExperimental('corp.safe-buffer');
    expect(() => reg.approve('corp.safe-buffer', 'approver', 'bob')).toThrow(/must pass fixture validation/);
    reg.recordValidation('corp.safe-buffer', { fixtureTestPassed: true, falsePositivesCount: 0, falseNegativesCount: 0 });
    expect(() => reg.approve('corp.safe-buffer', 'app-team', 'dev1')).toThrow(/Unauthorized role/);
    const approved = reg.approve('corp.safe-buffer', 'approver', 'alice');
    expect(approved.stage).toBe('approved');
    reg.deprecate('corp.safe-buffer');
    expect(reg.listByStage('deprecated')).toHaveLength(1);
  });

  it('runs AI Migration Copilot in both deterministic fallback and AI-assisted modes', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'copilot-app', version: '1.0.0', dependencies: { express: '^4.18.0' } }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const det = await askMigrationCopilot(dir, 'What risks exist for util.isArray?');
    expect(det.mode).toBe('deterministic-evidence');
    expect(det.answer).toContain('Node 18 -> 24');

    const aiProv = createAiProvider({
      kind: 'openai',
      model: 'gpt-4o',
      transport: async () => ({ text: 'Grounded copilot answer.', tokensUsed: 12, estimatedCostUsd: 0.001, model: 'gpt-4o' }),
    });
    const ai = await askMigrationCopilot(dir, 'Summarize risks', { provider: aiProv });
    expect(ai.mode).toBe('ai-assisted');
    expect(ai.answer).toBe('Grounded copilot answer.');
  });

  it('maintains tamper-evident hash-chained MigrationAuditLogger with secret redaction & correlationId', () => {
    const logger = new MigrationAuditLogger();
    logger.record({
      schema: 1,
      migrationId: 'mig-1',
      projectId: 'proj-1',
      serviceId: 'svc-1',
      sourceVersion: 18,
      targetVersion: 24,
      timestamp: '2026-11-29T00:00:00Z',
      durationMs: 120,
      recipesExecuted: ['nexus.util-is-array'],
      fileChanges: [{ file: 'index.js', edits: 1 }],
      dependencyChanges: [],
      validationResults: { overallPassed: true, stages: [] },
      failures: ['Failed with token https://user:super_secret_pw@git.corp/repo'],
      recoveryOperations: [],
      status: 'succeeded',
    });
    const recs = logger.getRecords();
    expect(recs[0]?.correlationId).toBe('corr-mig-1');
    expect(recs[0]?.failures[0]).not.toContain('super_secret_pw');
    expect(logger.verifyHashChain()).toEqual({ valid: true, count: 1 });
  });

  it('exposes /api/risk, /api/policy, and /api/copilot on the HTTP Control-Plane server', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'srv-p4', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const handle = await startNexusServer({ port: 0, allowedRoots: [dir] });
    try {
      const authHdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${handle.authToken}` };
      const rRisk = await fetch(`${handle.url}/api/risk`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ dir }),
      });
      expect(rRisk.status).toBe(200);
      expect(((await rRisk.json()) as { factors: unknown[] }).factors).toHaveLength(5);

      const rPol = await fetch(`${handle.url}/api/policy`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ environment: 'production', testsPassed: false }),
      });
      expect(rPol.status).toBe(200);
      expect(((await rPol.json()) as { blocked: boolean }).blocked).toBe(true);

      const rCop = await fetch(`${handle.url}/api/copilot`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ dir, question: 'Explain risks' }),
      });
      expect(rCop.status).toBe(200);
      expect(((await rCop.json()) as { mode: string }).mode).toBe('deterministic-evidence');
    } finally {
      await handle.close();
    }
  });
});
