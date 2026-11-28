import type { CliContext } from '../core/cmd.js';
import { runOpenCommand } from '../commands/open.js';

export function registerOpen(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('open <projectDir> <target>')
      .description('Resolve a <file>[:<line>] inside projectDir cleanly and print safe clickable URIs (no source text).'),
  )
    .option('--json', 'print JSON output instead of plain URI lines')
    .action((projectDir: string, target: string, opts: { json?: boolean }) => {
      return ctx.run(() => runOpenCommand({ projectDir, target, json: opts.json }));
    });
}
