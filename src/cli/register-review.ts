import type { CliContext } from '../core/cmd.js';
import { planReview } from '../review/planner.js';
import { planGitReview } from '../review/git-scope.js';

/** Planning only: explicit paths or local Git tree metadata. No source reads or execution. */
export function registerReview(ctx: CliContext): void {
  const review = ctx.program.command('review').description('governed Nexus code review (planning only)');
  review.command('pr <repo>')
    .description('plan review of committed local PR changes; no source read or review execution')
    .requiredOption('--base <ref>', 'local base reference')
    .requiredOption('--head <ref>', 'local head reference')
    .action(async (repo: string, opts: { base: string; head: string }) => {
      await ctx.run(() => {
        const plan = planGitReview(repo, opts.base, opts.head);
        return { exitCode: plan.status === 'planned' ? 0 : 1, stdout: plan };
      });
    });
  review.command('plan')
    .description('select candidate review specialists from supplied relative paths; no review is executed')
    .option('--file <path>', 'relative file path; repeatable', (value: string, previous: string[] = []) => [...previous, value])
    .action(async (opts: { file?: string[] }) => {
      await ctx.run(() => {
        const plan = planReview(opts.file ?? []);
        return { exitCode: plan.status === 'planned' ? 0 : 1, stdout: plan };
      });
    });
}
