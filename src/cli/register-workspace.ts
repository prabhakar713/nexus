import type { CliContext } from '../core/cmd.js';
import { runWorkspaceCommand } from '../commands/workspace.js';

export function registerWorkspace(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('workspace <projectDir>')
      .description('Discover npm/yarn/pnpm monorepo workspaces, run per-member detection, and roll up the worst-case verdict.'),
  ).action((projectDir: string) => {
    return ctx.run(() => runWorkspaceCommand(projectDir));
  });
}
