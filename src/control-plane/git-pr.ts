/**
 * Safe Git & Pull Request Provider Abstraction (Prompt 12 Section 8).
 *
 * Never force-pushes, never auto-merges, and never opens external PRs unless
 * explicitly enabled (`pullRequestEnabled: true`).
 */

import { gitChildEnv, gitLockArgs } from '../core/git-lock.js';

export interface PullRequestInput {
  repoPath: string;
  branch: string;
  title: string;
  body: string;
}

export interface PullRequestResult {
  opened: boolean;
  url?: string;
  error?: string;
}

export interface GitProvider {
  createBranch(repoPath: string, branch: string): Promise<void>;
  openPullRequest(input: PullRequestInput): Promise<PullRequestResult>;
}

export function formatMigrationBranch(fromMajor: number, toMajor: number, campaignId: string): string {
  return `nexus/node-${fromMajor}-to-${toMajor}/${campaignId}`;
}

/**
 * Offline / air-gapped in-memory GitProvider used for dry-runs, local governance
 * simulation, and unit tests. Real remote PR creation requires supplying a custom
 * GitProvider implementation (NEXUS itself performs zero network egress).
 */
export class MockGitProvider implements GitProvider {
  readonly branches: Array<{ repoPath: string; branch: string }> = [];
  readonly pullRequests: PullRequestInput[] = [];
  private readonly shouldFailPr: boolean;

  constructor(opts: { shouldFailPr?: boolean } = {}) {
    this.shouldFailPr = Boolean(opts.shouldFailPr);
  }

  async createBranch(repoPath: string, branch: string): Promise<void> {
    this.branches.push({ repoPath, branch });
  }

  async openPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
    if (this.shouldFailPr) {
      return { opened: false, error: 'Mock Git provider PR creation failure.' };
    }
    this.pullRequests.push(input);
    return {
      opened: true,
      url: `https://git.internal.local/pr/${this.pullRequests.length}`,
    };
  }
}

export interface RemoteGitProviderConfig {
  owner: string;
  repo: string;
  baseBranch?: string;
  authEnvVar?: string;
  apiBaseUrl?: string;
}

/**
 * GitHub REST API v3 Pull Request provider. Requires explicit token in `authEnvVar`
 * (defaults to `GITHUB_TOKEN`). Never force-pushes or auto-merges.
 */
export class GitHubPrProvider implements GitProvider {
  private readonly baseBranch: string;
  private readonly authEnvVar: string;
  private readonly apiBaseUrl: string;

  constructor(private readonly cfg: RemoteGitProviderConfig) {
    this.baseBranch = cfg.baseBranch ?? 'main';
    this.authEnvVar = cfg.authEnvVar ?? 'GITHUB_TOKEN';
    this.apiBaseUrl = (cfg.apiBaseUrl ?? 'https://api.github.com').replace(/\/$/, '');
  }

  async createBranch(repoPath: string, branch: string): Promise<void> {
    if (!branch || branch.startsWith('-') || /\s|\.\./.test(branch)) {
      throw new Error(`Unsafe git branch name: "${branch}"`);
    }
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', [...gitLockArgs(repoPath), 'checkout', '-B', branch], {
      cwd: repoPath,
      env: gitChildEnv(),
      stdio: 'ignore',
    });
  }

  async openPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
    const token = process.env[this.authEnvVar];
    if (!token) {
      return { opened: false, error: `Missing GitHub token in env var ${this.authEnvVar}.` };
    }
    const url = `${this.apiBaseUrl}/repos/${this.cfg.owner}/${this.cfg.repo}/pulls`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'enbd-nexus-control-plane',
      },
      body: JSON.stringify({
        title: input.title,
        head: input.branch,
        base: this.baseBranch,
        body: input.body,
      }),
    });
    if (!res.ok) {
      return { opened: false, error: `GitHub PR API HTTP ${res.status}` };
    }
    const data = (await res.json()) as { html_url?: string };
    return { opened: true, url: data.html_url };
  }
}

/**
 * GitLab REST API v4 Merge Request provider. Requires explicit token in `authEnvVar`
 * (defaults to `GITLAB_TOKEN`). Never force-pushes or auto-merges.
 */
export class GitLabPrProvider implements GitProvider {
  private readonly baseBranch: string;
  private readonly authEnvVar: string;
  private readonly apiBaseUrl: string;

  constructor(private readonly cfg: RemoteGitProviderConfig) {
    this.baseBranch = cfg.baseBranch ?? 'main';
    this.authEnvVar = cfg.authEnvVar ?? 'GITLAB_TOKEN';
    this.apiBaseUrl = (cfg.apiBaseUrl ?? 'https://gitlab.com/api/v4').replace(/\/$/, '');
  }

  async createBranch(repoPath: string, branch: string): Promise<void> {
    if (!branch || branch.startsWith('-') || /\s|\.\./.test(branch)) {
      throw new Error(`Unsafe git branch name: "${branch}"`);
    }
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', [...gitLockArgs(repoPath), 'checkout', '-B', branch], {
      cwd: repoPath,
      env: gitChildEnv(),
      stdio: 'ignore',
    });
  }

  async openPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
    const token = process.env[this.authEnvVar];
    if (!token) {
      return { opened: false, error: `Missing GitLab token in env var ${this.authEnvVar}.` };
    }
    const projectId = encodeURIComponent(`${this.cfg.owner}/${this.cfg.repo}`);
    const url = `${this.apiBaseUrl}/projects/${projectId}/merge_requests`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'PRIVATE-TOKEN': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: input.title,
        source_branch: input.branch,
        target_branch: this.baseBranch,
        description: input.body,
      }),
    });
    if (!res.ok) {
      return { opened: false, error: `GitLab MR API HTTP ${res.status}` };
    }
    const data = (await res.json()) as { web_url?: string };
    return { opened: true, url: data.web_url };
  }
}

export interface PrCandidateItem {
  id: string;
  repo: string;
  packageGroup: string;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  title: string;
}

export interface PlannedPrBatch {
  batchKey: string;
  repo: string;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  title: string;
  items: PrCandidateItem[];
  deferred: boolean;
}

/**
 * Group migration/dependency PRs by packageGroup or risk tier and enforce a
 * Renovate-style `maxOpenPrs` cap per run.
 */
export function groupAndPlanPullRequests(
  items: PrCandidateItem[],
  opts: { groupBy?: 'package-group' | 'risk'; maxOpenPrs?: number; activeOpenPrs?: number } = {},
): PlannedPrBatch[] {
  const groupBy = opts.groupBy ?? 'package-group';
  const maxOpenPrs = Math.max(1, opts.maxOpenPrs ?? 5);
  let remainingBudget = Math.max(0, maxOpenPrs - (opts.activeOpenPrs ?? 0));

  const groups = new Map<string, PrCandidateItem[]>();
  for (const item of items) {
    const key = groupBy === 'risk' ? `${item.repo}::${item.riskTier}` : `${item.repo}::${item.packageGroup}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  const riskRank = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
  const batches: PlannedPrBatch[] = [];
  for (const [batchKey, groupItems] of groups) {
    const highestRisk = groupItems.reduce<'LOW' | 'MEDIUM' | 'HIGH'>(
      (acc, cur) => (riskRank[cur.riskTier] > riskRank[acc] ? cur.riskTier : acc),
      'LOW',
    );
    const deferred = remainingBudget <= 0;
    if (!deferred) remainingBudget--;
    batches.push({
      batchKey,
      repo: groupItems[0].repo,
      riskTier: highestRisk,
      title: `chore(nexus): ${groupItems[0].packageGroup} (${groupItems.length} update${groupItems.length === 1 ? '' : 's'})`,
      items: groupItems,
      deferred,
    });
  }
  return batches;
}

export interface OpenPrState {
  prNumber: number;
  baseSha: string;
  hasConflicts?: boolean;
}

export function reconcileStalePrs(
  openPrs: OpenPrState[],
  currentMainSha: string,
): Array<OpenPrState & { needsRebase: boolean; reason?: string }> {
  return openPrs.map((pr) => {
    if (pr.hasConflicts) {
      return { ...pr, needsRebase: true, reason: 'merge-conflicts' };
    }
    if (pr.baseSha !== currentMainSha) {
      return { ...pr, needsRebase: true, reason: 'base-branch-advanced' };
    }
    return { ...pr, needsRebase: false };
  });
}
