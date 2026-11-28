import type { CliContext } from '../core/cmd.js';
import { runUpgrade } from '../commands/upgrade.js';
import type { UpgradeArgs } from '../upgrade/flags.js';

const collect = (value: string, previous: string[] | undefined): string[] => [...(previous ?? []), value];

/**
 * Registers `nexus upgrade`. Every dangerous flag has a long name only: there is no short alias for --yes, --apply, --commit,
 * --accept-dep, --accept-baseline-failure or --restart, and no --force, --allow-dirty or --no-verify.
 */
export function registerUpgrade(ctx: CliContext): void {
  const cmd = ctx.program.command('upgrade')
    .description('Plan, apply and check a Node upgrade for one service (14 to 24), one hop at a time. Dry run by default. Never pushes.');
  ctx.withAudit(cmd)
    .option('--project <dir>', 'the service folder (default: the current folder)', '.')
    .option('--from <major>', 'start from this Node major (14 to 23) instead of the declared one')
    .option('--out <dir>', 'evidence folder outside the project (default: from the workspace settings)')
    .option('--apply', 'write the edits of the next hop (needs a clean git tree; asks first unless --yes)')
    .option('--execute', 'run install, lint, test and build on the old and the target Node. This runs the service code.')
    .option('--yes', 'answer yes to the apply question')
    .option('--no-input', 'never ask a question')
    .option('--provider <kind>', 'auto, docker, path or none', 'auto')
    .option('--node-bin <major=path>', 'a node binary for one major, for the path provider (repeatable)', collect)
    .option('--allow-scripts', 'allow dependency install scripts (default is npm ci --ignore-scripts)')
    .option('--path <mode>', 'stepwise (default) or jump', 'stepwise')
    .option('--hops <n>', 'how many hops this run does: a number or all (default 1)')
    .option('--commit', 'commit each applied hop locally (never pushes)')
    .option('--bump-runtime', 'also move the runtime declarations (Dockerfile, package.json engines, ...) to Node 24 at the end')
    .option('--pin <version>', 'with --bump-runtime: write this exact Node version')
    .option('--ticket <id>', 'a change ticket id, written to the commit messages and the report')
    .option('--check', 'exit 1 when a dry run would change something')
    .option('--strict', 'exit 1 on an AMBER verdict')
    .option('--until <stage>', 'stop after this stage: understand, baseline, plan, detect, dry-run, apply, verify')
    .option('--accept-dep <name>', 'accept the risk of one dependency yourself (repeatable). The verdict can never be GREEN.', collect)
    .option('--accept-baseline-failure <reason>', 'continue although tests already fail on the old Node. The verdict can never be GREEN.')
    .option('--expect-digest <sha>', 'refuse unless the plan digest starts with this value (needs --hops 1)')
    .option('--restart', 'move the saved progress aside and start again')
    .option('--no-probes', 'never start another program (docker) to find a runtime provider')
    .option('--format <kind>', 'text (default), json or vscode')
    .option('--json', 'print the result envelope as JSON (same as --format json)')
    .option('--verbose', 'also print the calls and files of each stage')
    .option('--accessible', 'plain lines for screen readers: no rules, status first')
    .option('--ascii', 'ASCII only')
    .option('--color <when>', 'auto, never or always', 'auto')
    .action(async (opts: UpgradeArgs & { input?: boolean; probes?: boolean }) => {
      const args: UpgradeArgs = { ...opts, noInput: opts.input === false, noProbes: opts.probes === false };
      const json = args.json === true || args.format === 'json';
      await ctx.run(() => runUpgrade(args, json ? {} : { progress: (line: string) => { process.stderr.write(line + '\n'); } }));
    });
}
