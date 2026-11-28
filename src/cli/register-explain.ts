/**
 * CLI registration of `nexus explain <topic>` (T49, UX design 08 section 2.3). Seam of SPEC phase 3 section 0.4: the handler is pure
 * (src/commands/explain.ts), this file only wires commander. The integrator calls registerExplain(ctx) from src/cli/index.ts.
 */
import type { CliContext } from '../core/cmd.js';
import { runExplain } from '../commands/explain.js';

export function registerExplain(ctx: CliContext): void {
  ctx.withAudit(ctx.program.command('explain <topic>').description('Explain an error code (NX-E204), a detect rule (NX-R001), an unproven-site code (NX-U001), a recipe id, or "path --from <major>". Read-only; needs no project and no network.'))
    .option('--from <major>', 'with the topic "path": the Node major the service runs today, for example 14')
    .option('--format <format>', 'text or json', 'text')
    .action(async (topic: string, opts: { from?: string; format?: string }) => {
      await ctx.run(() => runExplain({ topic, from: opts.from, format: opts.format }));
    });
}
