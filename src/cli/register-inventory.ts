import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { runInventory } from '../commands/inventory.js';
import { compareInventoryBaselines, type InventorySnapshotLike } from '../inventory/compare.js';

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

  ctx.withAudit(
    ctx.program
      .command('inventory-compare <beforeJson> <afterJson>')
      .description('Compare before and after inventory JSON snapshots for missing HTTP routes, consumers, producers, scheduled jobs, and entry points.')
      .option('--fail-on-regression', 'exit 1 when any baseline regression is detected')
      .option('--json', 'Output as JSON'),
  ).action(async (beforeJson: string, afterJson: string, opts: { failOnRegression?: boolean; json?: boolean }) => {
    await ctx.run(() => {
      const before = JSON.parse(readFileSync(path.resolve(beforeJson), 'utf8')) as InventorySnapshotLike;
      const after = JSON.parse(readFileSync(path.resolve(afterJson), 'utf8')) as InventorySnapshotLike;
      const diff = compareInventoryBaselines(before, after);
      const exitCode = opts.failOnRegression && diff.regressionDetected ? 1 : 0;
      if (opts.json) return { exitCode, stdout: diff };
      const lines = [
        `Inventory Baseline Diff: ${diff.regressionDetected ? 'REGRESSION DETECTED' : 'NO REGRESSION'}`,
        `Missing routes (${diff.missingRoutes.length}): ${diff.missingRoutes.join(', ') || 'none'}`,
        `Missing consumers (${diff.missingConsumers.length}): ${diff.missingConsumers.join(', ') || 'none'}`,
        `Missing producers (${diff.missingProducers.length}): ${diff.missingProducers.join(', ') || 'none'}`,
        `Missing scheduled jobs (${diff.missingScheduledJobs.length}): ${diff.missingScheduledJobs.join(', ') || 'none'}`,
        `Missing entry points (${diff.missingEntryPoints.length}): ${diff.missingEntryPoints.join(', ') || 'none'}`,
      ];
      return { exitCode, stdoutText: lines.join('\n') + '\n' };
    });
  });
}
