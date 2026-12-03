import type { CliContext } from '../core/cmd.js';
import { runUndoCommand } from '../commands/undo.js';

export function registerUndo(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('undo <dir>')
      .description('Export a reverse patch and optionally revert the last NEXUS commit cleanly.')
      .option('--commit <sha>', 'Specific NEXUS commit SHA to revert (defaults to latest "nexus: " commit)')
      .option('--patch-out <file>', 'Write the redacted reverse patch to a file outside the project')
      .option('--write', 'Apply the reverse patch and create a revert commit (requires clean git tree)')
      .option('--force', 'Skip the clean git working tree check when writing'),
  ).action((dir: string, opts: { commit?: string; patchOut?: string; write?: boolean; force?: boolean }) => {
    return ctx.run(() => runUndoCommand(dir, opts));
  });
}
