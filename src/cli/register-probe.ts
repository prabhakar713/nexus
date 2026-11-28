import type { CliContext } from '../core/cmd.js';
import { runProbeCommand, runProbeDiffCommand } from '../commands/probe.js';

export function registerProbe(ctx: CliContext): void {
  const cmd = ctx.withAudit(
    ctx.program
      .command('probe')
      .description('Measure real Node.js runtime behaviours (OpenSSL 3, HTTP keep-alive/timeouts, streams, DNS, Intl, globals) on a Node binary.'),
  )
    .option('--node-bin <path>', 'path to the Node executable to probe (default: current Node)')
    .option('--out <file>', 'write probe JSON to this file')
    .action((opts: { nodeBin?: string; out?: string }) => {
      return ctx.run(() => runProbeCommand(opts));
    });

  ctx.withAudit(
    cmd
      .command('diff <oldProbe> <newProbe>')
      .description('Diff two probe snapshots and map every runtime difference to NEXUS knowledge-base entries.'),
  ).action((oldProbe: string, newProbe: string) => {
    return ctx.run(() => runProbeDiffCommand(oldProbe, newProbe));
  });
}
