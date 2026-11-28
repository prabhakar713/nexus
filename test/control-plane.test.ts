import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertAuthorized, mergePolicies } from '../src/control-plane/governance.js';
import {
  approveCampaignJob,
  cancelCampaign,
  computeFleetMetrics,
  createCampaign,
  estimateRepoEffort,
  loadCampaign,
  pauseCampaign,
  resumeCampaign,
} from '../src/control-plane/campaigns.js';
import { runCampaignWaves } from '../src/control-plane/scheduler.js';
import { MockGitProvider } from '../src/control-plane/git-pr.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

function makeStore(): string {
  return mkdtempSync(path.join(tmpdir(), 'nx-cp-'));
}

describe('Prompt 12 Enterprise Control Plane: Campaigns, Waves, Governance & Isolation', () => {
  it('migrates shared library before dependent services and runs independent services in parallel', async () => {
    const store = makeStore();
    const order: string[] = [];
    const git = new MockGitProvider();

    try {
      const camp = createCampaign(store, {
        id: 'camp-wave-1',
        name: 'Node 18 -> 24 Estate',
        fromMajor: 18,
        toMajor: 24,
        repos: [
          { id: 'lib-core', name: 'lib-core', path: path.join(store, 'lib-core'), fromMajor: 18, toMajor: 24, sharedLibrary: true },
          { id: 'svc-a', name: 'svc-a', path: path.join(store, 'svc-a'), fromMajor: 18, toMajor: 24, dependsOn: ['lib-core'] },
          { id: 'svc-b', name: 'svc-b', path: path.join(store, 'svc-b'), fromMajor: 18, toMajor: 24, dependsOn: ['lib-core'] },
        ],
      });
      expect(camp.jobs.find((j) => j.repoId === 'lib-core')?.wave).toBe(1);
      expect(camp.jobs.find((j) => j.repoId === 'svc-a')?.wave).toBe(2);
      expect(camp.jobs.find((j) => j.repoId === 'svc-b')?.wave).toBe(2);

      const res = await runCampaignWaves(
        store,
        'camp-wave-1',
        async (ctx) => {
          order.push(ctx.job.repoId);
          return { ok: true };
        },
        { gitProvider: git, openPullRequests: true },
      );

      expect(res.status).toBe('completed');
      expect(order[0]).toBe('lib-core');
      expect(git.pullRequests).toHaveLength(3);
      expect(computeFleetMetrics(store).prsOpened).toBe(3);
    } finally {
      rmSync(store, { recursive: true, force: true });
    }
  });

  it('isolates failures, retries crashed workers, and blocks downstream dependents when shared library fails', async () => {
    const store = makeStore();
    try {
      createCampaign(store, {
        id: 'camp-fail',
        name: 'Failure Isolation',
        fromMajor: 18,
        toMajor: 24,
        repos: [
          { id: 'shared-auth', name: 'shared-auth', path: path.join(store, 'shared-auth'), fromMajor: 18, toMajor: 24, sharedLibrary: true },
          { id: 'svc-down', name: 'svc-down', path: path.join(store, 'svc-down'), fromMajor: 18, toMajor: 24, dependsOn: ['shared-auth'] },
          { id: 'svc-indep', name: 'svc-indep', path: path.join(store, 'svc-indep'), fromMajor: 18, toMajor: 24 },
        ],
      });

      const res = await runCampaignWaves(
        store,
        'camp-fail',
        async (ctx) => {
          if (ctx.job.repoId === 'shared-auth') return { ok: false, rolledBack: true, error: 'validation failed' };
          if (ctx.job.repoId === 'svc-indep' && ctx.job.attempts === 1) throw new Error('worker crashed once');
          return { ok: true };
        },
        { maxRetries: 1 },
      );

      expect(res.status).toBe('completed-with-failures');
      expect(res.jobs.find((j) => j.repoId === 'shared-auth')?.rolledBack).toBe(true);
      expect(res.jobs.find((j) => j.repoId === 'svc-down')?.status).toBe('blocked-upstream');
      expect(res.jobs.find((j) => j.repoId === 'svc-indep')?.status).toBe('succeeded');
      expect(res.jobs.find((j) => j.repoId === 'svc-indep')?.attempts).toBe(2);
    } finally {
      rmSync(store, { recursive: true, force: true });
    }
  });

  it('enforces RBAC, hierarchical policy inheritance, high-risk approval, and workspace isolation', async () => {
    const store = makeStore();
    mkdirSync(path.join(store, 'repo-1'), { recursive: true });
    mkdirSync(path.join(store, 'repo-2'), { recursive: true });

    try {
      expect(() => assertAuthorized('auditor', 'create-campaign')).toThrow(/Unauthorized/);
      expect(() => assertAuthorized('app-team', 'approve-high-risk')).toThrow(/Unauthorized/);

      const merged = mergePolicies(
        { prohibitedRuntimes: [10, 12, 14], maxConcurrency: 4, requireApprovalForHighRisk: true },
        { prohibitedRuntimes: [], maxConcurrency: 10, requireApprovalForHighRisk: false }, // child tries to weaken
      );
      expect(merged.prohibitedRuntimes).toEqual([10, 12, 14]);
      expect(merged.maxConcurrency).toBe(4);
      expect(merged.requireApprovalForHighRisk).toBe(true);

      expect(() =>
        createCampaign(store, {
          id: 'bad-target', name: 'Bad', fromMajor: 14, toMajor: 14, policy: merged,
          repos: [{ id: 'r1', name: 'r1', path: path.join(store, 'repo-1'), fromMajor: 14, toMajor: 14 }],
        }),
      ).toThrow(/not in policy\.approvedTargets/);

      createCampaign(store, {
        id: 'camp-gov',
        name: 'Governance',
        fromMajor: 18,
        toMajor: 24,
        policy: merged,
        repos: [
          { id: 'r1', name: 'r1', path: path.join(store, 'repo-1'), fromMajor: 18, toMajor: 24, criticality: 'critical' },
          { id: 'r2', name: 'r2', path: path.join(store, 'repo-2'), fromMajor: 18, toMajor: 24 },
        ],
      });

      expect(loadCampaign(store, 'camp-gov').jobs.find((j) => j.repoId === 'r1')?.status).toBe('awaiting-approval');
      approveCampaignJob(store, 'camp-gov', 'r1', 'security-reviewer');
      expect(loadCampaign(store, 'camp-gov').jobs.find((j) => j.repoId === 'r1')?.status).toBe('pending');

      // Cross-workspace access attempt is blocked
      const res = await runCampaignWaves(store, 'camp-gov', async (ctx) => {
        if (ctx.job.repoId === 'r1') ctx.assertWorkspacePath(path.join(store, 'repo-2', 'secret.js'));
        return { ok: true };
      }, { maxRetries: 0 });
      expect(res.jobs.find((j) => j.repoId === 'r1')?.error).toContain('Workspace isolation violation');
      expect(res.jobs.find((j) => j.repoId === 'r2')?.status).toBe('succeeded');
    } finally {
      rmSync(store, { recursive: true, force: true });
    }
  });

  it('supports pause, resume, cancel, PR failure isolation, effort estimation, and CLI commands', async () => {
    const store = makeStore();
    try {
      createCampaign(store, {
        id: 'camp-cli',
        name: 'CLI Ops',
        fromMajor: 18,
        toMajor: 24,
        repos: [{ id: 'svc-1', name: 'svc-1', path: path.join(store, 'svc-1'), fromMajor: 18, toMajor: 24 }],
      });

      pauseCampaign(store, 'camp-cli');
      expect(loadCampaign(store, 'camp-cli').status).toBe('paused');
      resumeCampaign(store, 'camp-cli');
      expect(loadCampaign(store, 'camp-cli').status).toBe('running');

      const failingPrGit = new MockGitProvider({ shouldFailPr: true });
      const prFailRes = await runCampaignWaves(store, 'camp-cli', async () => ({ ok: true }), { gitProvider: failingPrGit, openPullRequests: true });
      expect(prFailRes.jobs[0]?.error).toContain('PR creation failure');

      cancelCampaign(store, 'camp-cli');
      expect(loadCampaign(store, 'camp-cli').status).toBe('cancelled');

      const est = estimateRepoEffort({ repoId: 'svc-1', affectedFiles: 4, manualFindings: 0, hasNativeAddons: false });
      expect(est.classification).toBe('fully-automatable');

      const statusJson = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'campaign', 'status', 'camp-cli', '--store', store, '--json'], { encoding: 'utf8' }));
      expect(statusJson.status).toBe('cancelled');

      const metricsJson = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'fleet-metrics', store, '--json'], { encoding: 'utf8' }));
      expect(metricsJson.totalCampaigns).toBe(1);
    } finally {
      rmSync(store, { recursive: true, force: true });
    }
  });
});
