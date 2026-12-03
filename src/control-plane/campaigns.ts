/**
 * Migration Campaign Management, Wave Grouping & Effort Estimation (Prompt 12 Sections 5, 6, 16, 17).
 *
 * Persists campaigns in `.nexus-control-plane/campaigns/` with pause/resume/cancel
 * controls, topological wave planning, and evidence-backed effort estimation.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { withExclusiveLock } from '../core/file-lock.js';
import {
  assertAuthorized,
  DEFAULT_POLICY,
  type EnterprisePolicy,
  type EnterpriseRole,
  type FleetMetricsSummary,
} from './governance.js';

export type CampaignStatus = 'planned' | 'running' | 'paused' | 'cancelled' | 'completed' | 'completed-with-failures';
export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'rolled-back' | 'blocked-upstream' | 'awaiting-approval' | 'skipped';

export interface CampaignRepoSpec {
  id: string;
  name: string;
  path: string;
  fromMajor: number;
  toMajor: number;
  dependsOn?: string[];
  criticality?: 'low' | 'medium' | 'high' | 'critical';
  sharedLibrary?: boolean;
  owner?: string;
}

export interface CampaignJob {
  repoId: string;
  repoName: string;
  repoPath: string;
  wave: number;
  dependsOn: string[];
  status: JobStatus;
  attempts: number;
  rolledBack: boolean;
  prUrl?: string;
  error?: string;
}

export interface MigrationCampaign {
  schema: 1;
  id: string;
  name: string;
  fromMajor: number;
  toMajor: number;
  status: CampaignStatus;
  policy: EnterprisePolicy;
  jobs: CampaignJob[];
  createdAt: string;
  updatedAt: string;
}

export interface EffortEstimate {
  schema: 1;
  repoId: string;
  classification: 'fully-automatable' | 'mostly-automatable' | 'partially-automatable' | 'manual';
  confidence: 'high' | 'medium' | 'low';
  assumptions: string[];
}

const SAFE_CAMPAIGN_ID = /^[a-zA-Z0-9._-]+$/;

function assertSafeCampaignId(id: string): void {
  if (!id || !SAFE_CAMPAIGN_ID.test(id) || id === '.' || id === '..' || id.includes('..')) {
    throw new Error(`Invalid campaign ID "${id}": must match ^[a-zA-Z0-9._-]+$ without path traversal.`);
  }
}

function storeDir(root: string): string {
  return path.join(path.resolve(root), '.nexus-control-plane', 'campaigns');
}

export function saveCampaign(root: string, campaign: MigrationCampaign): string {
  assertSafeCampaignId(campaign.id);
  const dir = storeDir(root);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${campaign.id}.json`);
  campaign.updatedAt = new Date().toISOString();
  withExclusiveLock(`${file}.lock`, () => {
    writeFileSync(file, JSON.stringify(campaign, null, 2) + '\n', 'utf8');
  });
  return file;
}

export function loadCampaign(root: string, campaignId: string): MigrationCampaign {
  assertSafeCampaignId(campaignId);
  const file = path.join(storeDir(root), `${campaignId}.json`);
  if (!existsSync(file)) throw new Error(`Campaign "${campaignId}" not found.`);
  return JSON.parse(readFileSync(file, 'utf8')) as MigrationCampaign;
}

export function listCampaigns(root: string): MigrationCampaign[] {
  const dir = storeDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as MigrationCampaign);
}

/** Topological wave assignment: shared libraries & dependencies always precede consumers. */
function assignWaves(repos: CampaignRepoSpec[]): Map<string, number> {
  const byId = new Map(repos.map((r) => [r.id, r]));
  const waveMap = new Map<string, number>();
  const visiting = new Set<string>();

  const compute = (id: string): number => {
    if (waveMap.has(id)) return waveMap.get(id)!;
    if (visiting.has(id)) throw new Error(`Circular service dependency detected involving "${id}".`);
    visiting.add(id);
    const repo = byId.get(id);
    let maxDep = 0;
    for (const dep of repo?.dependsOn ?? []) {
      if (byId.has(dep)) maxDep = Math.max(maxDep, compute(dep));
    }
    visiting.delete(id);
    const w = maxDep + 1;
    waveMap.set(id, w);
    return w;
  };

  for (const r of repos) compute(r.id);
  return waveMap;
}

export function createCampaign(
  root: string,
  opts: {
    id: string;
    name: string;
    fromMajor: number;
    toMajor: number;
    repos: CampaignRepoSpec[];
    policy?: Partial<EnterprisePolicy>;
    actorRole?: EnterpriseRole;
  },
): MigrationCampaign {
  assertAuthorized(opts.actorRole ?? 'migration-admin', 'create-campaign');
  const policy: EnterprisePolicy = { ...DEFAULT_POLICY, ...(opts.policy ?? {}) };

  if (!policy.approvedTargets.includes(opts.toMajor)) {
    throw new Error(`Target Node ${opts.toMajor} is not in policy.approvedTargets [${policy.approvedTargets.join(', ')}].`);
  }
  if (policy.prohibitedRuntimes.includes(opts.toMajor)) {
    throw new Error(`Target Node ${opts.toMajor} is prohibited by enterprise policy.`);
  }

  const waves = assignWaves(opts.repos);
  const jobs: CampaignJob[] = opts.repos.map((r) => ({
    repoId: r.id,
    repoName: r.name,
    repoPath: path.resolve(r.path),
    wave: waves.get(r.id) ?? 1,
    dependsOn: r.dependsOn ?? [],
    status: r.criticality === 'critical' && policy.requireApprovalForHighRisk ? 'awaiting-approval' : 'pending',
    attempts: 0,
    rolledBack: false,
  }));

  const now = new Date().toISOString();
  const campaign: MigrationCampaign = {
    schema: 1,
    id: opts.id,
    name: opts.name,
    fromMajor: opts.fromMajor,
    toMajor: opts.toMajor,
    status: 'planned',
    policy,
    jobs,
    createdAt: now,
    updatedAt: now,
  };
  saveCampaign(root, campaign);
  return campaign;
}

export function pauseCampaign(root: string, campaignId: string, actorRole: EnterpriseRole = 'migration-admin'): MigrationCampaign {
  assertAuthorized(actorRole, 'run-campaign');
  const c = loadCampaign(root, campaignId);
  c.status = 'paused';
  saveCampaign(root, c);
  return c;
}

export function resumeCampaign(root: string, campaignId: string, actorRole: EnterpriseRole = 'migration-admin'): MigrationCampaign {
  assertAuthorized(actorRole, 'run-campaign');
  const c = loadCampaign(root, campaignId);
  if (c.status === 'cancelled') throw new Error('Cannot resume a cancelled campaign.');
  c.status = 'running';
  saveCampaign(root, c);
  return c;
}

export function cancelCampaign(root: string, campaignId: string, actorRole: EnterpriseRole = 'migration-admin'): MigrationCampaign {
  assertAuthorized(actorRole, 'run-campaign');
  const c = loadCampaign(root, campaignId);
  c.status = 'cancelled';
  for (const j of c.jobs) {
    if (j.status === 'pending' || j.status === 'awaiting-approval') j.status = 'skipped';
  }
  saveCampaign(root, c);
  return c;
}

export function approveCampaignJob(root: string, campaignId: string, repoId: string, actorRole: EnterpriseRole): MigrationCampaign {
  assertAuthorized(actorRole, 'approve-high-risk');
  const c = loadCampaign(root, campaignId);
  const job = c.jobs.find((j) => j.repoId === repoId);
  if (!job) throw new Error(`Job "${repoId}" not found in campaign "${campaignId}".`);
  if (job.status === 'awaiting-approval') job.status = 'pending';
  saveCampaign(root, c);
  return c;
}

export function estimateRepoEffort(input: {
  repoId: string;
  affectedFiles: number;
  manualFindings: number;
  hasNativeAddons: boolean;
}): EffortEstimate {
  const classification: EffortEstimate['classification'] =
    input.manualFindings === 0 && !input.hasNativeAddons ? 'fully-automatable'
    : input.manualFindings <= 3 && !input.hasNativeAddons ? 'mostly-automatable'
    : input.manualFindings <= 10 ? 'partially-automatable'
    : 'manual';

  return {
    schema: 1,
    repoId: input.repoId,
    classification,
    confidence: input.hasNativeAddons ? 'medium' : 'high',
    assumptions: [
      `Based on ${input.affectedFiles} affected file(s) and ${input.manualFindings} manual-review finding(s).`,
      ...(input.hasNativeAddons ? ['Native addon recompilation/verification required on target runtime.'] : []),
    ],
  };
}

export function computeFleetMetrics(root: string): FleetMetricsSummary {
  const campaigns = listCampaigns(root);
  const allJobs = campaigns.flatMap((c) => c.jobs);
  return {
    schema: 1,
    totalCampaigns: campaigns.length,
    totalJobs: allJobs.length,
    succeeded: allJobs.filter((j) => j.status === 'succeeded').length,
    failed: allJobs.filter((j) => j.status === 'failed').length,
    blockedUpstream: allJobs.filter((j) => j.status === 'blocked-upstream').length,
    rolledBack: allJobs.filter((j) => j.rolledBack).length,
    pendingApprovals: allJobs.filter((j) => j.status === 'awaiting-approval').length,
    prsOpened: allJobs.filter((j) => Boolean(j.prUrl)).length,
  };
}

export const AUTONOMOUS_WORKFLOW_STEPS = [
  'DISCOVER',
  'ANALYZE',
  'ASSESS_RISK',
  'CREATE_PLAN',
  'EVALUATE_POLICY',
  'REQUEST_APPROVAL',
  'CREATE_ISOLATED_WORKSPACE',
  'APPLY_RECIPES',
  'VALIDATE',
  'GENERATE_REPORT',
  'REQUEST_FINAL_APPROVAL',
  'CREATE_PULL_REQUEST',
] as const;

export type AutonomousWorkflowStep = (typeof AUTONOMOUS_WORKFLOW_STEPS)[number];

export type OperationControlTier =
  | 'auto-low-risk'
  | 'approval-required'
  | 'manual-intervention'
  | 'prohibited';

export function classifyAutonomousOperation(input: {
  prohibitedByPolicy?: boolean;
  hasManualOnlySites?: boolean;
  requiresApproval?: boolean;
}): OperationControlTier {
  if (input.prohibitedByPolicy) return 'prohibited';
  if (input.hasManualOnlySites) return 'manual-intervention';
  if (input.requiresApproval) return 'approval-required';
  return 'auto-low-risk';
}
