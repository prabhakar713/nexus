/**
 * CLI registration of `nexus doctor` v2 (T50, UX design 02-doctor.md). It REPLACES the action of the existing doctor command:
 * the integrator deletes the old `withAudit(program.command('doctor')...)` block in src/cli/index.ts and calls registerDoctorV2(ctx) instead.
 * Same command name and description; JSON on stdout stays the default; exit 0 / 1 (--fail-on warn) / 2.
 */
import type { CliContext } from '../core/cmd.js';
import { runDoctorCommand } from '../commands/doctor-v2.js';

export function registerDoctorV2(ctx: CliContext): void {
  ctx.withAudit(ctx.program.command('doctor').description('Check this machine (Node, git, npm, temp folder, parser) and, with --project, one service. Prints names and yes/no facts only, never values.'))
    .option('--project <dir>', 'also check this service folder (read-only)')
    .option('--format <format>', 'json (default) or text')
    .option('--fail-on <level>', 'fail (default) or warn: with warn, a warning exits 1')
    .option('--no-probes', 'do not start other programs (powershell, reg, docker, fsutil, git config, git status)')
    .option('--show-host', 'print the registry host name (only that) in the registry check')
    .option('--out <dir>', 'evidence folder to test (free space, file locking; must be outside the project)')
    .option('--accessible', 'plain text for screen readers (implies --format text)')
    .option('--color <when>', 'auto (default), never or always (text view)')
    .action(async (opts: { project?: string; format?: string; failOn?: string; probes?: boolean; showHost?: boolean; out?: string; accessible?: boolean; color?: string }) => {
      await ctx.run(() => runDoctorCommand({
        project: opts.project, format: opts.format, failOn: opts.failOn, noProbes: opts.probes === false, showHost: opts.showHost === true,
        out: opts.out, accessible: opts.accessible === true, color: opts.color,
      }));
    });
}
