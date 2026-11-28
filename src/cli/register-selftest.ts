import type { CliContext } from '../core/cmd.js';
import { runSelftestCommand, type SelftestArgs } from '../commands/selftest.js';

/**
 * `nexus selftest` (T46, SPEC phase 3 section 6). Wiring only: the handler `runSelftestCommand` is pure of Commander.
 * Integrator: import and call `registerSelftest(ctx)` from src/cli/index.ts like the other register functions (SPEC 0.4).
 */
export function registerSelftest(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('selftest')
      .description('Check that this NEXUS bundle works on this machine, with no npm and no network: 24 checks (Node, bundle hashes, parser, an embedded fixture through scan, detect, plan, run, report, deps; git; temp folder; paths with spaces, non-ASCII letters and over 260 characters; CRLF and BOM; clock). Prints names and yes/no facts only: no path, user name or environment value. Exit 0 PASS or PASS_WITH_WARNINGS, 1 FAIL or INCOMPLETE, 2 usage error.'),
  )
    .option('--out <file>', 'write the redacted selftest.json here (a new file, in an existing folder, outside every git work tree)')
    .option('--format <kind>', 'json (default) or text', 'json')
    .option('--keep', 'keep the temporary folder and print its path on stderr (never in the document)')
    .option('--now <iso>', 'ISO-8601 instant used as runAt (default: the clock)')
    .action(async (opts: SelftestArgs) => {
      await ctx.run(() => runSelftestCommand(opts));
    });
}
