/**
 * Safe Git & Pull Request Provider Abstraction (Prompt 12 Section 8).
 *
 * Never force-pushes, never auto-merges, and never opens external PRs unless
 * explicitly enabled (`pullRequestEnabled: true`).
 */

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
