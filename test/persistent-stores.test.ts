import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ReleaseIntelligenceCollector } from '../src/intelligence/release-collector.js';
import { CompatibilityKnowledgeGraph } from '../src/intelligence/compat-graph.js';
import { RecipeGovernanceRegistry } from '../src/recipes/governance.js';
import { FileSystemRecipeGovernanceStore } from '../src/control-plane/recipe-governance-store.js';
import { WorkerPool } from '../src/control-plane/worker-pool.js';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { createNexusBackup, restoreNexusBackup } from '../src/enterprise/backup.js';

describe('Persistent Portfolio, Knowledge, Governance & Worker Stores', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-persist-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('persists ReleaseIntelligenceCollector, CompatibilityKnowledgeGraph, RecipeGovernanceRegistry, and WorkerPool across restarts', () => {
    const dir = makeTmp();

    // 1. ReleaseIntelligenceCollector
    const colPath = path.join(dir, 'release-collector.json');
    const col1 = new ReleaseIntelligenceCollector(colPath);
    col1.ingest([
      {
        id: 'rel-persist-1',
        sourceType: 'nodejs-release',
        sourceUrl: 'https://nodejs.org/en/blog/release/v24.0.0',
        retrievedAt: '2026-11-28T00:00:00Z',
        affectedMajors: [24],
        subject: 'url.parse',
        changeKind: 'deprecated',
        summary: 'DEP0169 url.parse deprecation.',
        recommendedAction: 'Use WHATWG URL',
      },
    ]);
    col1.approveRecord('rel-persist-1');
    const col2 = new ReleaseIntelligenceCollector(colPath);
    expect(col2.listApproved()).toHaveLength(1);

    // 2. CompatibilityKnowledgeGraph
    const graphPath = path.join(dir, 'compat-graph.json');
    const g1 = new CompatibilityKnowledgeGraph(graphPath);
    g1.addRelation({
      id: 'rel-g-1',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'builtin-api',
      targetId: 'SlowBuffer',
      relation: 'removes',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Removed in Node 24',
      recipeIds: ['nexus.slowbuffer'],
    });
    const g2 = new CompatibilityKnowledgeGraph(graphPath);
    expect(g2.queryByTarget('builtin-api', 'SlowBuffer', 18, 24)).toHaveLength(1);

    // 3. RecipeGovernanceRegistry via FileSystemRecipeGovernanceStore
    const govPath = path.join(dir, 'recipe-governance.json');
    const reg1 = new RecipeGovernanceRegistry(new FileSystemRecipeGovernanceStore(govPath));
    reg1.propose({
      id: 'custom.persist.recipe',
      version: '1.0.0',
      description: 'Persistent recipe',
      sourceProvenance: 'author-created',
      proposedBy: 'dev@bank.local',
      confidence: 0.95,
    });
    reg1.recordValidation('custom.persist.recipe', { fixtureTestPassed: true, falsePositivesCount: 0, falseNegativesCount: 0, qualityScore: 95 });
    const reg2 = new RecipeGovernanceRegistry(new FileSystemRecipeGovernanceStore(govPath));
    expect(reg2.listByStage('validated')).toHaveLength(1);

    // 4. WorkerPool
    const wpPath = path.join(dir, 'workers.json');
    const wp1 = new WorkerPool(30_000, wpPath);
    wp1.registerWorker('worker-persist-1', ['node24'], 4, 1000);
    const wp2 = new WorkerPool(30_000, wpPath);
    expect(wp2.listWorkers()).toHaveLength(1);
    expect(wp2.listWorkers()[0].workerId).toBe('worker-persist-1');
  });

  it('wires stateDir in startNexusServer and supports full SHA-256 backup & restore', async () => {
    const stateDir = makeTmp();
    const backupDir = makeTmp();
    const restoreDir = makeTmp();
    const secret = 'persistent-server-secret-12345';

    const handle = await startNexusServer({ port: 0, authSecret: secret, stateDir });
    try {
      const token = issueAuthToken('admin@bank.local', 'auditor', secret, 120);
      const monRes = await fetch(`${handle.url}/api/monitor/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          records: [
            {
              id: 'srv-up-1',
              sourceType: 'nodejs-deprecation',
              sourceUrl: 'https://nodejs.org/api/deprecations.html',
              retrievedAt: '2026-11-28T00:00:00Z',
              affectedMajors: [24],
              subject: 'util.isArray',
              changeKind: 'removed',
              summary: 'Removed in Node 24.',
              recommendedAction: 'Use Array.isArray()',
            },
          ],
        }),
      });
      expect(monRes.status).toBe(200);
      expect(existsSync(path.join(stateDir, 'release-collector.json'))).toBe(true);
    } finally {
      await handle.close();
    }

    const manifest = createNexusBackup(stateDir, backupDir);
    expect(manifest.files.some((f) => f.rel === 'release-collector.json')).toBe(true);
    restoreNexusBackup(backupDir, restoreDir);
    const restoredCol = new ReleaseIntelligenceCollector(path.join(restoreDir, 'release-collector.json'));
    expect(restoredCol.listPendingReview()).toHaveLength(1);
  });
});
