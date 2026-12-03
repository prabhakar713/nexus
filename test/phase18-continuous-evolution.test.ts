import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { FileSystemRecipeGovernanceStore } from '../src/control-plane/recipe-governance-store.js';
import { createDefaultCompatibilityGraph } from '../src/intelligence/compat-graph.js';
import { FailureIntelligenceStore } from '../src/intelligence/failure-intelligence.js';
import { evaluateKnowledgeFreshness } from '../src/intelligence/freshness.js';
import { evaluateRecipeHealth } from '../src/intelligence/recipe-health.js';
import { ReleaseIntelligenceCollector } from '../src/intelligence/release-collector.js';
import { CompatibilityWatchlistStore } from '../src/intelligence/watchlist.js';
import { RecipeGovernanceRegistry } from '../src/recipes/governance.js';

describe('Phase 18: Continuous Product Evolution, Freshness, Watchlists, Failure Intel & Recipe Health', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p18-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('evaluates knowledge freshness states, watchlist alert deduplication, secret-redacted failure intel, and recipe health', () => {
    const stateDir = makeTmp();
    const graph = createDefaultCompatibilityGraph();
    const collector = new ReleaseIntelligenceCollector(path.join(stateDir, 'release-collector.json'));
    const nowMs = Date.parse('2026-11-29T00:00:00Z');

    collector.ingest(
      [
        {
          id: 'rec-current',
          sourceType: 'nodejs-release',
          sourceUrl: 'https://nodejs.org/dist/index.json',
          retrievedAt: '2026-11-20T00:00:00Z',
          affectedMajors: [24],
          subject: 'express',
          changeKind: 'behavior-change',
          summary: 'Express 5 router behavior check on Node 24.',
          recommendedAction: 'Run nexus detect',
          confidence: 'verified-fact',
        },
        {
          id: 'rec-stale',
          sourceType: 'nodejs-deprecation',
          sourceUrl: 'https://nodejs.org/api/deprecations.html',
          retrievedAt: '2024-01-01T00:00:00Z',
          affectedMajors: [22],
          subject: 'util.isArray',
          changeKind: 'deprecated',
          summary: 'util.isArray deprecated in Node 22.',
          recommendedAction: 'Use Array.isArray',
          confidence: 'verified-fact',
        },
      ],
      { maxAgeDays: 180, nowMs },
    );
    collector.approveRecord('rec-current');

    const freshness = evaluateKnowledgeFreshness(collector, graph, { maxAgeDays: 180, nowMs });
    expect(freshness.totalRecords).toBe(2);
    expect(freshness.countsByState.current).toBe(1);
    expect(freshness.countsByState.stale).toBe(1);

    // Watchlist deduplication + persistence
    const wlPath = path.join(stateDir, 'watchlist.json');
    const wl = new CompatibilityWatchlistStore(wlPath);
    wl.upsert({
      appId: 'orders-api',
      orgId: 'org-18',
      currentNodeMajor: 18,
      targetNodeMajor: 24,
      frameworks: ['express'],
      dependencies: ['express'],
      nativeAddons: [],
    });

    const eval1 = wl.evaluateAll(graph, collector, 'org-18');
    expect(eval1[0]?.alertTriggered).toBe(true);
    expect(eval1[0]?.deduplicated).toBe(false);

    const wlReloaded = new CompatibilityWatchlistStore(wlPath);
    const eval2 = wlReloaded.evaluateAll(graph, collector, 'org-18');
    expect(eval2[0]?.alertTriggered).toBe(false);
    expect(eval2[0]?.deduplicated).toBe(true);

    // Failure intelligence classification + secret redaction
    const fiPath = path.join(stateDir, 'failures.json');
    const fi = new FailureIntelligenceStore(fiPath);
    const rec = fi.recordFailure({
      id: 'f-1',
      message: 'native-gyp rebuild failed with token AKIAIOSFODNN7EXAMPLE',
      recipeId: 'nexus.util-is-array',
    });
    expect(rec.category).toBe('native-addon-failure');
    expect(rec.summary).not.toContain('AKIAIOSFODNN7EXAMPLE');

    // Recipe health monitor
    const gov = new RecipeGovernanceRegistry(new FileSystemRecipeGovernanceStore(path.join(stateDir, 'gov.json')));
    gov.propose({
      id: 'nexus.util-is-array',
      version: '1.0.0',
      description: 'Replace util.isArray',
      sourceProvenance: 'author-created',
      confidence: 0.99,
    });
    gov.recordValidation('nexus.util-is-array', {
      fixtureTestPassed: true,
      falsePositivesCount: 0,
      falseNegativesCount: 0,
    });
    gov.approve('nexus.util-is-array', 'platform-admin', 'reviewer@bank.local');

    const health = evaluateRecipeHealth(gov, freshness, fi);
    expect(health.totalRecipes).toBe(1);
    expect(health.degradedCount + health.staleKnowledgeCount).toBe(1);
  });

  it('exposes /api/intelligence/* endpoints and dashboard controls with stateDir & RBAC', async () => {
    const stateDir = makeTmp();
    const secret = 'phase18-continuous-intel-secret-123';
    const handle = await startNexusServer({ port: 0, authSecret: secret, stateDir });
    try {
      const adminTok = issueAuthToken('admin@bank.local', 'platform-admin', secret, 120, { orgId: 'org-18' });
      const auditorTok = issueAuthToken('auditor@bank.local', 'auditor', secret, 120, { orgId: 'org-18' });

      const postWl = await fetch(`${handle.url}/api/intelligence/watchlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({
          appId: 'billing-svc',
          orgId: 'org-18',
          currentNodeMajor: 18,
          targetNodeMajor: 24,
          frameworks: ['express'],
          dependencies: ['express'],
        }),
      });
      expect(postWl.status).toBe(201);

      const getWl = await fetch(`${handle.url}/api/intelligence/watchlist`, {
        headers: { Authorization: `Bearer ${auditorTok}`, 'x-nexus-org': 'org-18' },
      });
      expect(getWl.status).toBe(200);
      const wlJson = (await getWl.json()) as { entries: unknown[] };
      expect(wlJson.entries.length).toBe(1);

      const postFail = await fetch(`${handle.url}/api/intelligence/failures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ id: 'http-f1', message: 'TypeScript TS2339 error during migration' }),
      });
      expect(postFail.status).toBe(201);

      const freshRes = await fetch(`${handle.url}/api/intelligence/freshness`, {
        headers: { Authorization: `Bearer ${auditorTok}` },
      });
      expect(freshRes.status).toBe(200);

      const rhRes = await fetch(`${handle.url}/api/intelligence/recipe-health`, {
        headers: { Authorization: `Bearer ${auditorTok}` },
      });
      expect(rhRes.status).toBe(200);

      const dashHtml = await (await fetch(`${handle.url}/`)).text();
      expect(dashHtml).toContain('/api/intelligence/freshness');
      expect(dashHtml).toContain('/api/intelligence/watchlist');
    } finally {
      await handle.close();
    }
  });
});
