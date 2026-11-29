/**
 * CLI registration for Prompt 12 Enterprise Control Plane:
 *   nexus campaign status <campaignId> [--store <dir>] [--json]
 *   nexus campaign pause <campaignId> [--store <dir>] [--json]
 *   nexus campaign resume <campaignId> [--store <dir>] [--json]
 *   nexus campaign cancel <campaignId> [--store <dir>] [--json]
 *   nexus fleet-metrics [storeDir] [--json]
 */

import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import {
  cancelCampaign,
  computeFleetMetrics,
  listCampaigns,
  loadCampaign,
  pauseCampaign,
  resumeCampaign,
} from '../control-plane/campaigns.js';

export function registerControlPlane(ctx: CliContext): void {
  const cmd = ctx.program.command('campaign').description('Manage multi-repository migration campaigns and waves.');

  ctx.withAudit(
    cmd.command('list').description('List saved migration campaigns.').option('--store <dir>', 'Control plane store root', '.').option('--json', 'Output as JSON'),
  ).action(async (opts: { store: string; json?: boolean }) => {
    await ctx.run(() => {
      const list = listCampaigns(path.resolve(opts.store));
      if (opts.json) return { exitCode: 0, stdout: list };
      const lines = list.length === 0
        ? ['No campaigns found.']
        : list.map((c) => `${c.id} (${c.name}) — ${c.status} (${c.jobs.length} jobs)`);
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    cmd.command('status <campaignId>').description('Show campaign wave & job status.').option('--store <dir>', 'Control plane store root', '.').option('--json', 'Output as JSON'),
  ).action(async (campaignId: string, opts: { store: string; json?: boolean }) => {
    await ctx.run(() => {
      const c = loadCampaign(path.resolve(opts.store), campaignId);
      if (opts.json) return { exitCode: 0, stdout: c };
      const lines = [
        `Campaign ${c.id} (${c.name}) — ${c.status}`,
        ...c.jobs.map((j) => `  Wave ${j.wave} | ${j.repoId.padEnd(20)} | ${j.status}`),
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    cmd.command('pause <campaignId>').description('Pause a campaign.').option('--store <dir>', 'Control plane store root', '.').option('--json', 'Output as JSON'),
  ).action(async (campaignId: string, opts: { store: string; json?: boolean }) => {
    await ctx.run(() => {
      const c = pauseCampaign(path.resolve(opts.store), campaignId);
      return opts.json ? { exitCode: 0, stdout: c } : { exitCode: 0, stdoutText: `Paused campaign ${c.id}.\n` };
    });
  });

  ctx.withAudit(
    cmd.command('resume <campaignId>').description('Resume a paused campaign.').option('--store <dir>', 'Control plane store root', '.').option('--json', 'Output as JSON'),
  ).action(async (campaignId: string, opts: { store: string; json?: boolean }) => {
    await ctx.run(() => {
      const c = resumeCampaign(path.resolve(opts.store), campaignId);
      return opts.json ? { exitCode: 0, stdout: c } : { exitCode: 0, stdoutText: `Resumed campaign ${c.id}.\n` };
    });
  });

  ctx.withAudit(
    cmd.command('cancel <campaignId>').description('Cancel a campaign and skip pending jobs.').option('--store <dir>', 'Control plane store root', '.').option('--json', 'Output as JSON'),
  ).action(async (campaignId: string, opts: { store: string; json?: boolean }) => {
    await ctx.run(() => {
      const c = cancelCampaign(path.resolve(opts.store), campaignId);
      return opts.json ? { exitCode: 0, stdout: c } : { exitCode: 0, stdoutText: `Cancelled campaign ${c.id}.\n` };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('fleet-metrics [storeDir]')
      .description('Report real fleet-wide campaign, job, rollback, approval, and PR metrics.')
      .option('--json', 'Output as JSON'),
  ).action(async (storeDir: string | undefined, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const m = computeFleetMetrics(path.resolve(storeDir ?? '.'));
      if (opts.json) return { exitCode: 0, stdout: m };
      const lines = [
        `NEXUS Fleet Metrics`,
        `  Campaigns: ${m.totalCampaigns} | Jobs: ${m.totalJobs}`,
        `  Succeeded: ${m.succeeded} | Failed: ${m.failed} | Blocked Upstream: ${m.blockedUpstream}`,
        `  Rolled Back: ${m.rolledBack} | Pending Approvals: ${m.pendingApprovals} | PRs Opened: ${m.prsOpened}`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });
}
