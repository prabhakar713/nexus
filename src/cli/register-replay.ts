import type { CliContext } from '../core/cmd.js';
import { runReplayCommand } from '../commands/replay.js';

export function registerReplay(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('replay')
      .description('Run synthetic scenarios against old and new Node runtimes in isolation, check process survival, and compare responses via nexus compare.'),
  )
    .requiredOption('--project <dir>', 'service folder')
    .requiredOption('--requests <file>', 'synthetic requests JSON file')
    .requiredOption('--out <dir>', 'evidence directory outside the project')
    .requiredOption('--old-node <path>', 'path to the old Node binary')
    .option('--new-node <path>', 'path to the target Node binary (default: current Node)')
    .requiredOption('--start <script>', 'entry script relative to the project, e.g. src/server.js')
    .option('--health <path>', 'health check endpoint (default /health)', '/health')
    .option('--service <name>', 'service name override')
    .option('--allow-synthetic', 'bypass synthetic-data check only for explicitly verified test fixtures')
    .action((opts: { project: string; requests: string; out: string; oldNode: string; newNode?: string; start: string; health?: string; service?: string; allowSynthetic?: boolean }) => {
      return ctx.run(() => runReplayCommand(opts));
    });
}
