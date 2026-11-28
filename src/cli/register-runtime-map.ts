import type { CliContext } from '../core/cmd.js';
import { runRuntimeMapCommand } from '../commands/runtime-map.js';
import { TARGET_MAJOR } from '../core/target.js';

export function registerRuntimeMap(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('runtime-map <projectDir>')
      .description('List every Node.js runtime and toolchain selector across the repository and flag drift against the target major.'),
  )
    .option('--target <major>', 'target Node major (default 24)', String(TARGET_MAJOR))
    .action((projectDir: string, opts: { target?: string }) => {
      return ctx.run(() => runRuntimeMapCommand(projectDir, opts));
    });
}
