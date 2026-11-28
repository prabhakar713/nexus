import type { CliContext } from '../core/cmd.js';
import { runLeapCheck, runLeapTemplate, runLeapValidateCatalog } from '../commands/leap.js';

const collect = (value: string, previous: string[] = []): string[] => [...previous, value];

/** Registers `nexus leap check|validate-catalog|template` (T43). Wire it from src/cli/index.ts: `registerLeap(ctx)`. */
export function registerLeap(ctx: CliContext): void {
  const leap = ctx.program.command('leap').description('Offline check of a service lockfile against the catalog the LEAP administrators export. NEXUS never queries a registry and never reads .npmrc contents.');

  ctx.withAudit(leap.command('check <dir>').description('Per dependency: is the installed version in LEAP, is the Node 24 target in LEAP, where was it resolved from, is it deprecated, is the catalog too old. Read-only. Exit 0 nothing at the --fail-on level, 1 otherwise, 2 for unusable input.'))
    .option('--catalog <file>', 'the LEAP catalog export (leap-catalog.json); default: NEXUS_LEAP_CATALOG')
    .option('--depdb <file>', 'dependency database (nexus-depdb or dependency-compat.json); default: NEXUS_DEPDB')
    .option('--leap-host <host>', 'a host name or registry URL that is LEAP (repeatable); default: NEXUS_LEAP_HOSTS, comma-separated', collect)
    .option('--target <major>', 'target Node major (default 24; the dependency database describes Node 24)')
    .option('--max-age-days <n>', 'the catalog is stale when older than this many days (default 30)')
    .option('--now <iso>', 'the instant used for the catalog age (ISO-8601, default: the clock; tests pass it)')
    .option('--fail-on <level>', 'exit 1 at this level or worse: blocked (default), review, or inconclusive (anything but CLEAN)')
    .option('--out <file>', 'also write the JSON report here (outside the project; never overwrites)')
    .option('--format <kind>', 'json (default) or text', 'json')
    .action(async (dir: string, opts: { catalog?: string; depdb?: string; leapHost?: string[]; target?: string; maxAgeDays?: string; now?: string; failOn?: string; out?: string; format?: string }) => {
      await ctx.run(() => runLeapCheck({ dir, catalog: opts.catalog, depdb: opts.depdb, leapHost: opts.leapHost, target: opts.target, maxAgeDays: opts.maxAgeDays, now: opts.now, failOn: opts.failOn, out: opts.out, format: opts.format }));
    });

  ctx.withAudit(leap.command('validate-catalog <file>').description('Validate a LEAP catalog file. Exit 0 valid, 2 invalid (prints the error list; the file content is never echoed).'))
    .action(async (file: string) => {
      await ctx.run(() => runLeapValidateCatalog(file));
    });

  ctx.withAudit(leap.command('template').description('Print an example catalog (no file is read or written).'))
    .action(async () => {
      await ctx.run(() => runLeapTemplate());
    });
}
