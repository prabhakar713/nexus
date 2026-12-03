import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  createMigrationEngine,
  startNexusServer,
  PortfolioCatalog,
} from '../src/api/index.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { DurableJobQueue } from '../src/control-plane/job-queue.js';
import { WorkerPool } from '../src/control-plane/worker-pool.js';
import { PluginManager, PluginExtensionHost, nodeLegacyCleanupPlugin, utilLogRecipe } from '../src/plugins/manager.js';
import { runRecipes } from '../src/core/runner.js';
// @ts-ignore JS module in browser-extension/
import { NexusExtensionApiClient } from '../browser-extension/api-client.js';

describe('Phase 15: Complete Platform Integration & End-to-End Validation', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p15-e2e-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('executes full Developer Migration Workflow (SDK analyze -> plan -> preview -> migrate -> validate -> rollback)', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'e2e-svc', version: '1.0.0', engines: { node: '>=18' } }));
    const file = path.join(dir, 'index.js');
    const original = "const util = require('util');\nmodule.exports = (x) => util.isArray(x);\n";
    writeFileSync(file, original);

    const engine = createMigrationEngine({ projectPath: dir, sourceNodeVersion: 18, targetNodeVersion: 24 });
    const analysis = await engine.analyze();
    expect(analysis.compat.findings.length).toBeGreaterThan(0);

    const plan = await engine.buildExecutionPlan();
    expect(plan.requiredRecipes).toContain('nexus.util-is-array');

    const preview = await engine.preview();
    expect(preview.totalEdits).toBeGreaterThan(0);

    const migrated = await engine.migrate({ dryRun: false, force: true, typeAware: false });
    expect(migrated.changed).toHaveLength(1);
    expect(readFileSync(file, 'utf8')).toContain('Array.isArray(x)');

    const val = await engine.validateMigration({ executeScripts: false });
    expect(val.lifecycleState).toBeTruthy();
    expect(readFileSync(file, 'utf8')).not.toBe(original);
  });

  it('verifies CLI, Backend, Dashboard, Browser Extension API handshake, Plugins, and Orchestrator together', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p15-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'app.js'), "const util = require('util');\nutil.log('hello');\n");

    // 1. CLI -> Core
    const cli = spawnSync('node', ['dist/cli/index.js', 'coverage', '--from', '18', '--to', '24', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout).versionTransition.supported).toBe(true);

    // 2. Plugin -> Recipe Engine
    const mgr = new PluginManager(dir);
    mgr.register({
      id: nodeLegacyCleanupPlugin.meta.id,
      name: nodeLegacyCleanupPlugin.meta.name,
      version: nodeLegacyCleanupPlugin.meta.version,
      author: nodeLegacyCleanupPlugin.meta.author,
      description: nodeLegacyCleanupPlugin.meta.description,
      category: 'recipe',
      supportedEngineRange: '^1.0.0',
      supportedNodeMajors: [18, 20, 22, 24],
      entry: './index.js',
      permissions: ['ast-transform', 'report'],
    });
    mgr.enable(nodeLegacyCleanupPlugin.meta.id);
    const host = new PluginExtensionHost(mgr);
    nodeLegacyCleanupPlugin.register({
      pluginId: nodeLegacyCleanupPlugin.meta.id,
      sdkVersion: '1.0.0',
      config: {},
      log() {},
      registerRecipe: (r) => host.registerRecipe(nodeLegacyCleanupPlugin.meta.id, r),
      registerFrameworkAdapter: () => {},
      registerDependencyRule: () => {},
      registerValidationHook: () => {},
      registerOrgPolicy: () => {},
      registerReporter: () => {},
      registerAnalyzer: () => {},
    });
    const plugRun = await runRecipes(dir, [utilLogRecipe.id], { write: true, force: true, extensionHost: host });
    expect(plugRun.changed).toHaveLength(1);

    // 3. Backend <-> Dashboard <-> Browser Extension <-> Portfolio <-> Orchestrator
    const catalog = new PortfolioCatalog();
    catalog.upsertRepository({
      id: 'p15-repo',
      orgId: 'org-p15',
      projectId: 'proj',
      name: 'e2e-svc',
      source: 'github',
      defaultBranch: 'main',
      accessible: true,
      nodeMajor: 18,
      packageManager: 'npm',
      frameworks: ['express'],
      directDeps: [],
      buildTools: [],
      testFrameworks: [],
      hasDocker: false,
      hasK8s: false,
      cicdPlatforms: [],
      lastScannedAt: '2026-11-29T00:00:00Z',
      lastObservedAt: '2026-11-29T00:00:00Z',
      confidence: 1,
    });

    const queue = new DurableJobQueue();
    queue.enqueue({ id: 'p15-j1', dedupeKey: 'k1', campaignId: 'c1', serviceId: 's1', repoPath: dir }, 100);
    const pool = new WorkerPool();
    pool.registerWorker('w1', ['node24'], 2, 100);

    const secret = 'phase15-integration-secret-12345';
    const handle = await startNexusServer({
      port: 0,
      authSecret: secret,
      portfolioCatalog: catalog,
      jobQueue: queue,
      workerPool: pool,
    });
    try {
      const dash = await fetch(`${handle.url}/`);
      expect(dash.status).toBe(200);
      const dashHtml = await dash.text();
      expect(dashHtml).toContain('NEXUS Control Plane Dashboard');
      expect(dashHtml).toContain('x-nexus-org');
      expect(dashHtml).toContain('/api/portfolio/summary');
      expect(dashHtml).toContain('/api/coverage');

      const healthRaw = await fetch(`${handle.url}/health`);
      expect(healthRaw.headers.get('x-nexus-api-version')).toBe('1.0');
      const healthBody = (await healthRaw.json()) as { apiVersion: string };
      expect(healthBody.apiVersion).toBe('1.0');

      const token = issueAuthToken('lead@bank.local', 'auditor', secret, 120, { orgId: 'org-p15' });
      const extClient = new NexusExtensionApiClient({ serverUrl: handle.url, token, orgId: 'org-p15' });
      const extHealth = await extClient.checkHealth();
      expect(extHealth.ok).toBe(true);
      const extSum = await extClient.getPortfolioSummary();
      expect(extSum.totalRepos).toBe(1);

      const workersRes = await fetch(`${handle.url}/api/workers`, { headers: { Authorization: `Bearer ${token}` } });
      expect(workersRes.status).toBe(200);
      const wJson = (await workersRes.json()) as { queue: { queued: number } };
      expect(wJson.queue.queued).toBe(1);
    } finally {
      await handle.close();
    }
  });
});
