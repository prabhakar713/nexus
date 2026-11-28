/**
 * CLI registration of `nexus init` (T55, UX design 08 section 2.5). The handler is src/commands/init.ts; this file only wires commander.
 * The integrator calls registerInit(ctx) from src/cli/index.ts.
 */
import type { CliContext } from '../core/cmd.js';
import { runInit } from '../commands/init.js';

export function registerInit(ctx: CliContext): void {
  ctx.withAudit(ctx.program.command('init').description('Prepare one service for VS Code and Claude: .vscode/tasks.json, nexus.workspace.json and, with --claude, the /nexus-upgrade command file. Dry run by default; never overwrites; never edits a tracked file.'))
    .option('--project <dir>', 'the service folder (default: the current folder)', '.')
    .option('--write', 'create the files (default: list the paths that would be created)')
    .option('--claude', 'also write ~/.claude/commands/nexus-upgrade.md (outside the project; needs --write)')
    .option('--workspace <dir>', 'folder for nexus.workspace.json (default: the folder that holds the service)')
    .action(async (opts: { project: string; write?: boolean; claude?: boolean; workspace?: string }) => {
      await ctx.run(() => runInit({ project: opts.project, write: opts.write === true, claude: opts.claude === true, workspace: opts.workspace }));
    });
}
