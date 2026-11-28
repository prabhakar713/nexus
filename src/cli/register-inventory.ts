import type { CliContext } from '../core/cmd.js';
import { runInventory } from '../commands/inventory.js';

/** `nexus inventory <dir>` wiring (T41, SPEC phase 3 sections 0.4 and 1.2). The integrator calls `registerInventory(ctx)` from src/cli/index.ts. */
export function registerInventory(ctx: CliContext): void {
  const cmd = ctx.program
    .command('inventory <dir>')
    .description('read-only map of what a service exposes (HTTP routes), consumes and schedules (messages, jobs) and needs (clients, env var names); file and line only, never values')
    .option('--format <format>', 'json | jsonl | csv', 'json')
    .option('--out <file>', 'write the document to a new file outside <dir>; stdout then prints a short summary')
    .option('--category <name>', 'restrict to a category; repeatable', (value: string, previous: string[] = []) => [...previous, value])
    .option('--kind <kind>', 'auto | service | library (library enables public-export items)', 'auto')
    .option('--literals <mode>', 'safe | none (none drops route paths, destinations and schedules)', 'safe')
    .option('--include-tests', 'include files under test/, tests/, __tests__/ and *.test.*, *.spec.*')
    .option('--fail-on <level>', 'review | unproven | none: exit 1 when an item at that level exists', 'none');
  ctx.withAudit(cmd);
  cmd.action(async (dir: string, opts: { format: string; out?: string; category?: string[]; kind: string; literals: string; includeTests?: boolean; failOn: string }) => {
    await ctx.run(() => runInventory({
      dir,
      format: opts.format,
      ...(opts.out === undefined ? {} : { out: opts.out }),
      ...(opts.category === undefined ? {} : { category: opts.category }),
      kind: opts.kind,
      literals: opts.literals,
      includeTests: opts.includeTests === true,
      failOn: opts.failOn,
    }));
  });
}
