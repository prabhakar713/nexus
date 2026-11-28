/**
 * Bounded Concurrent Wave Scheduler & Failure Isolation (Prompt 12 Sections 7, 14, 15).
 *
 * Executes waves in topological order, bounding parallel independent jobs to
 * `policy.maxConcurrency`. Enforces strict per-job workspace isolation, retries
 * eligible failed jobs, and marks downstream dependents `blocked-upstream` when
 * an upstream shared library fails.
 */

import path from 'node:path';
import { isInside } from '../core/inside.js';
import { assertAuthorized, type EnterpriseRole } from './governance.js';
import { loadCampaign, saveCampaign, type CampaignJob, type MigrationCampaign } from './campaigns.js';
import type { GitProvider } from './git-pr.js';
import { formatMigrationBranch } from './git-pr.js';

export interface WorkerContext {
  campaignId: string;
  job: CampaignJob;
  assignedWorkspace: string;
  /** Enforces that a worker cannot read/write outside its assigned workspace. */
  assertWorkspacePath: (targetPath: string) => void;
}

export type WorkerFn = (ctx: WorkerContext) => Promise<{ ok: boolean; rolledBack?: boolean; error?: string }>;

export interface RunWavesOptions {
  actorRole?: EnterpriseRole;
  maxRetries?: number;
  gitProvider?: GitProvider;
  openPullRequests?: boolean;
}

export async function runCampaignWaves(
  root: string,
  campaignId: string,
  workerFn: WorkerFn,
  opts: RunWavesOptions = {},
): Promise<MigrationCampaign> {
  assertAuthorized(opts.actorRole ?? 'migration-admin', 'run-campaign');
  const campaign = loadCampaign(root, campaignId);
  if (campaign.status === 'cancelled') throw new Error('Campaign is cancelled.');
  if (campaign.status === 'paused') return campaign;

  campaign.status = 'running';
  saveCampaign(root, campaign);

  const maxRetries = opts.maxRetries ?? 1;
  const maxConcurrency = Math.max(1, campaign.policy.maxConcurrency);
  const waveNumbers = [...new Set(campaign.jobs.map((j) => j.wave))].sort((a, b) => a - b);
  const failedOrBlockedIds = new Set<string>(
    campaign.jobs.filter((j) => j.status === 'failed' || j.status === 'blocked-upstream').map((j) => j.repoId),
  );

  for (const w of waveNumbers) {
    const current = loadCampaign(root, campaignId);
    if (current.status === 'paused' || current.status === 'cancelled') return current;

    const waveJobs = campaign.jobs.filter((j) => j.wave === w);

    // Block downstream jobs if any upstream dependency failed or was blocked
    for (const job of waveJobs) {
      if (job.dependsOn.some((dep) => failedOrBlockedIds.has(dep))) {
        job.status = 'blocked-upstream';
        job.error = 'Blocked because an upstream shared library or dependency failed.';
        failedOrBlockedIds.add(job.repoId);
      }
    }

    const runnable = waveJobs.filter((j) => j.status === 'pending' || j.status === 'failed');

    // Run in bounded concurrency batches
    for (let i = 0; i < runnable.length; i += maxConcurrency) {
      const batch = runnable.slice(i, i + maxConcurrency);
      await Promise.all(
        batch.map(async (job) => {
          const assignedWorkspace = path.resolve(job.repoPath);
          const ctx: WorkerContext = {
            campaignId: campaign.id,
            job,
            assignedWorkspace,
            assertWorkspacePath(targetPath: string) {
              if (!isInside(assignedWorkspace, path.resolve(targetPath))) {
                throw new Error(`Workspace isolation violation: job "${job.repoId}" attempted to access "${targetPath}".`);
              }
            },
          };

          let done = false;
          while (!done && job.attempts <= maxRetries) {
            job.attempts++;
            job.status = 'running';
            try {
              const res = await workerFn(ctx);
              if (res.ok) {
                job.status = 'succeeded';
                job.error = undefined;
                if (opts.gitProvider && opts.openPullRequests) {
                  const branch = formatMigrationBranch(campaign.fromMajor, campaign.toMajor, campaign.id);
                  await opts.gitProvider.createBranch(job.repoPath, branch);
                  const pr = await opts.gitProvider.openPullRequest({
                    repoPath: job.repoPath,
                    branch,
                    title: `Migrate ${job.repoName} from Node ${campaign.fromMajor} to ${campaign.toMajor}`,
                    body: `Campaign ${campaign.id} (Wave ${job.wave})`,
                  });
                  if (pr.opened && pr.url) job.prUrl = pr.url;
                  else if (pr.error) job.error = pr.error;
                }
                done = true;
              } else {
                job.status = 'failed';
                job.rolledBack = Boolean(res.rolledBack);
                job.error = res.error ?? 'Worker reported failure';
              }
            } catch (e) {
              job.status = 'failed';
              job.error = e instanceof Error ? e.message : String(e);
            }
          }

          if (job.status === 'failed') failedOrBlockedIds.add(job.repoId);
        }),
      );
      saveCampaign(root, campaign);
    }
  }

  const anyBad = campaign.jobs.some((j) => j.status === 'failed' || j.status === 'blocked-upstream' || j.status === 'awaiting-approval');
  campaign.status = anyBad ? 'completed-with-failures' : 'completed';
  saveCampaign(root, campaign);
  return campaign;
}
