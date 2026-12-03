import { describe, it, expect } from 'vitest';
import { performance } from 'node:perf_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  assertTenantAccess,
  TenantIsolationError,
  PortfolioCatalog,
  prioritizePortfolio,
  estimateApplicationEffort,
  PortfolioProgressTracker,
  exportPortfolioReport,
  startNexusServer,
} from '../src/api/index.js';
import { issueAuthToken } from '../src/control-plane/governance.js';

describe('Phase 12: Enterprise Application Portfolio Intelligence & Multi-Tenant Management', () => {
  it('enforces strict tenant isolation, N:M repo-to-app mapping, incremental discovery, and relationship confirmation', () => {
    expect(() => assertTenantAccess('org-a', 'org-b')).toThrow(TenantIsolationError);

    const catalog = new PortfolioCatalog();
    const r1 = catalog.upsertRepository({
      id: 'repo-monorepo',
      orgId: 'org-a',
      projectId: 'proj-1',
      name: 'core-monorepo',
      source: 'github',
      defaultBranch: 'main',
      commitSha: 'abc123',
      accessible: true,
      nodeMajor: 18,
      packageManager: 'pnpm',
      frameworks: ['express', 'nestjs'],
      directDeps: [{ name: 'express', version: '4.18.2', vulnerable: true }],
      buildTools: ['tsc'],
      testFrameworks: ['vitest'],
      hasDocker: true,
      hasK8s: true,
      cicdPlatforms: ['github-actions'],
      lastScannedAt: '2026-11-29T00:00:00Z',
      lastObservedAt: '2026-11-29T00:00:00Z',
      confidence: 0.95,
    });
    expect(r1.skippedUnchanged).toBe(false);

    // Incremental scan with identical commitSha skips unnecessary full re-scan
    const r1Again = catalog.upsertRepository(r1.repo, { incremental: true });
    expect(r1Again.skippedUnchanged).toBe(true);

    // Monorepo maps to multiple applications
    catalog.registerApplication({
      id: 'app-payments',
      orgId: 'org-a',
      name: 'Payments API',
      owningTeamId: 'team-pay',
      criticality: 'critical',
      repoIds: ['repo-monorepo'],
      serviceIds: ['svc-pay-1'],
      environments: ['staging', 'prod'],
    });
    catalog.registerApplication({
      id: 'app-reporting',
      orgId: 'org-a',
      name: 'Reporting Worker',
      owningTeamId: 'team-rep',
      criticality: 'low',
      repoIds: ['repo-monorepo'],
      serviceIds: ['svc-rep-1'],
      environments: ['prod'],
    });
    catalog.registerApplication({
      id: 'app-org-b',
      orgId: 'org-b',
      name: 'Other Org App',
      owningTeamId: 'team-b',
      criticality: 'high',
      repoIds: [],
      serviceIds: [],
      environments: ['prod'],
    });

    catalog.addRelationship({
      id: 'rel-1',
      orgId: 'org-a',
      fromKind: 'application',
      fromId: 'app-reporting',
      toKind: 'application',
      toId: 'app-payments',
      relationType: 'depends-on',
      provenance: 'inferred',
      confidence: 0.65,
      evidence: 'package.json dependency',
      lastVerifiedAt: '2026-11-29T00:00:00Z',
    });

    expect(catalog.listRelationships('org-a', 'inferred')).toHaveLength(1);
    const confirmed = catalog.confirmRelationship('org-a', 'rel-1', 'verified service mesh trace', '2026-11-29T01:00:00Z');
    expect(confirmed.provenance).toBe('confirmed');
    expect(() => catalog.confirmRelationship('org-b', 'rel-1', 'hack', '2026-11-29T02:00:00Z')).toThrow(TenantIsolationError);

    expect(catalog.listApplications('org-a')).toHaveLength(2);
    expect(catalog.listApplications('org-b')).toHaveLength(1);
  });

  it('computes explainable priorities, effort estimates, 8-stage progress, redacted exports, and tenant-enforced HTTP APIs', async () => {
    const catalog = new PortfolioCatalog();
    catalog.upsertRepository({
      id: 'repo-1',
      orgId: 'bank-1',
      projectId: 'p1',
      name: 'ledger-svc',
      source: 'gitlab',
      defaultBranch: 'main',
      accessible: true,
      nodeMajor: 16,
      packageManager: 'npm',
      frameworks: ['express'],
      directDeps: [
        { name: 'bcrypt', version: '5.0.0', native: true },
        { name: 'old-lib', version: '1.0.0', vulnerable: true },
      ],
      buildTools: ['tsc'],
      testFrameworks: ['jest'],
      hasDocker: true,
      hasK8s: true,
      cicdPlatforms: ['gitlab-ci'],
      lastScannedAt: '2026-11-29T00:00:00Z',
      lastObservedAt: '2026-11-29T00:00:00Z',
      confidence: 1,
    });
    const app = {
      id: 'app-ledger',
      orgId: 'bank-1',
      name: 'Ledger Service',
      owningTeamId: 'team-core',
      criticality: 'critical' as const,
      repoIds: ['repo-1'],
      serviceIds: ['svc-ledger'],
      environments: ['dev', 'uat', 'prod'],
    };
    catalog.registerApplication(app);

    const priorities = prioritizePortfolio(catalog, 'bank-1');
    expect(priorities).toHaveLength(1);
    expect(priorities[0].bucket).toBe('specialist-required');
    expect(priorities[0].technicalPriorityScore).toBeGreaterThan(50);

    const effort = estimateApplicationEffort(app, catalog.listRepositories('bank-1'), { historicalMultiplier: 1.2 });
    expect(effort.confidence).toBe('high');
    expect(effort.totalEstimatedHours).toBeGreaterThan(10);

    const tracker = new PortfolioProgressTracker();
    tracker.record({ appId: 'app-ledger', orgId: 'bank-1', stage: 'transformed', blocked: false, failed: false, updatedAt: '2026-11-29T00:00:00Z' });
    const prog = tracker.summarize('bank-1', 1);
    expect(prog.transformedOnly).toBe(1);
    expect(prog.productionConfirmed).toBe(0);
    expect(prog.productionCompletionPct).toBe(0);

    const csv = exportPortfolioReport(catalog, 'bank-1', 'csv');
    expect(csv).toContain('repo-1,bank-1,ledger-svc,16,npm');

    const secret = 'phase12-portfolio-secret-12345';
    const handle = await startNexusServer({ port: 0, authSecret: secret, portfolioCatalog: catalog });
    try {
      const token = issueAuthToken('leader@bank.local', 'auditor', secret, 120, { orgId: 'bank-1' });
      const denied = await fetch(`${handle.url}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(denied.status).toBe(403);

      const mismatch = await fetch(`${handle.url}/api/portfolio/summary?orgId=other-org`, {
        headers: { Authorization: `Bearer ${token}`, 'x-nexus-org': 'bank-1' },
      });
      expect(mismatch.status).toBe(403);

      const okSum = await fetch(`${handle.url}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${token}`, 'x-nexus-org': 'bank-1' },
      });
      expect(okSum.status).toBe(200);
      const sumJson = (await okSum.json()) as { totalRepos: number; unsupportedEolRepos: string[] };
      expect(sumJson.totalRepos).toBe(1);
      expect(sumJson.unsupportedEolRepos).toEqual(['repo-1']);
    } finally {
      await handle.close();
    }
  });

  it('scales portfolio catalog ingestion and indexed technology summaries across 10 to 10,000 repositories', () => {
    const timings: Array<{ repos: number; ingestMs: number; summaryMs: number }> = [];
    for (const count of [10, 100, 500, 1000, 5000, 10000]) {
      const cat = new PortfolioCatalog();
      const t0 = performance.now();
      for (let i = 0; i < count; i++) {
        cat.upsertRepository({
          id: `r-${i}`,
          orgId: 'scale-org',
          projectId: 'p',
          name: `repo-${i}`,
          source: 'github',
          defaultBranch: 'main',
          accessible: true,
          nodeMajor: i % 2 === 0 ? 18 : 22,
          packageManager: 'npm',
          frameworks: ['express'],
          directDeps: [{ name: 'express', version: '4.18.2' }],
          buildTools: ['tsc'],
          testFrameworks: ['vitest'],
          hasDocker: true,
          hasK8s: false,
          cicdPlatforms: ['github-actions'],
          lastScannedAt: '2026-11-29T00:00:00Z',
          lastObservedAt: '2026-11-29T00:00:00Z',
          confidence: 1,
        });
      }
      const ingestMs = +(performance.now() - t0).toFixed(2);
      const t1 = performance.now();
      const summary = cat.summarizeTechnologyInventory('scale-org');
      const summaryMs = +(performance.now() - t1).toFixed(2);
      expect(summary.totalRepos).toBe(count);
      timings.push({ repos: count, ingestMs, summaryMs });
    }
    console.log('PHASE12_SCALE_TIMINGS:', JSON.stringify(timings));
    expect(timings[timings.length - 1].summaryMs).toBeLessThan(500);
  });

  it('persists PortfolioCatalog & ProgressTracker to disk and serves nexus portfolio CLI subcommands', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-p12-persist-'));
    try {
      const storeFile = path.join(dir, 'portfolio.json');
      const progFile = path.join(dir, 'progress.json');
      const cat1 = new PortfolioCatalog(storeFile);
      cat1.upsertRepository({
        id: 'disk-repo-1',
        orgId: 'org-disk',
        projectId: 'p1',
        name: 'billing-api',
        source: 'github',
        defaultBranch: 'main',
        accessible: true,
        nodeMajor: 18,
        packageManager: 'npm',
        frameworks: ['express'],
        directDeps: [],
        buildTools: ['tsc'],
        testFrameworks: ['vitest'],
        hasDocker: true,
        hasK8s: true,
        cicdPlatforms: ['github-actions'],
        lastScannedAt: '2026-11-29T00:00:00Z',
        lastObservedAt: '2026-11-29T00:00:00Z',
        confidence: 1,
      });
      cat1.registerApplication({
        id: 'app-bill',
        orgId: 'org-disk',
        name: 'Billing',
        owningTeamId: 't1',
        criticality: 'high',
        repoIds: ['disk-repo-1'],
        serviceIds: ['svc-bill'],
        environments: ['prod'],
      });

      const cat2 = new PortfolioCatalog(storeFile);
      expect(cat2.listRepositories('org-disk')).toHaveLength(1);
      expect(cat2.listApplications('org-disk')).toHaveLength(1);

      const t1 = new PortfolioProgressTracker(progFile);
      t1.record({ appId: 'app-bill', orgId: 'org-disk', stage: 'production-confirmed', blocked: false, failed: false, updatedAt: '2026-11-29T00:00:00Z' });
      const t2 = new PortfolioProgressTracker(progFile);
      expect(t2.summarize('org-disk', 1).productionConfirmed).toBe(1);

      const cliSum = spawnSync('node', ['dist/cli/index.js', 'portfolio', 'summary', storeFile, '--org', 'org-disk', '--json'], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });
      expect(cliSum.status).toBe(0);
      expect(JSON.parse(cliSum.stdout).totalRepos).toBe(1);

      const cliExp = spawnSync('node', ['dist/cli/index.js', 'portfolio', 'export', storeFile, '--org', 'org-disk', '--format', 'csv'], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });
      expect(cliExp.status).toBe(0);
      expect(cliExp.stdout).toContain('disk-repo-1,org-disk,billing-api,18,npm');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
