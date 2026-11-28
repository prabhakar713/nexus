import type { CliContext } from '../core/cmd.js';
import { runGuardCheckCommand, runGuardInitCommand } from '../commands/guard.js';

export function registerGuard(ctx: CliContext): void {
  const guard = ctx.program
    .command('guard')
    .description('Baseline freeze and differential CI gate using stable nxf_ findings fingerprints (never leaks source code).');

  ctx.withAudit(
    guard
      .command('init <projectDir>')
      .description('Create or update a guard baseline of current findings.')
      .requiredOption('--baseline <file>', 'baseline JSON file path')
      .option('--expires <YYYY-MM-DD>', 'expiry date after which guard check fails even without new findings')
      .option('--today <YYYY-MM-DD>', 'override current date for deterministic baseline timestamps'),
  ).action((projectDir: string, opts: { baseline: string; expires?: string; today?: string }) => {
    return ctx.run(() => runGuardInitCommand(projectDir, opts));
  });

  ctx.withAudit(
    guard
      .command('check <projectDir>')
      .description('Fail with exit code 1 only on new (unbaselined) findings or an expired baseline.')
      .requiredOption('--baseline <file>', 'baseline JSON file path')
      .option('--today <YYYY-MM-DD>', 'override UTC date YYYY-MM-DD for expiry checks')
      .option('--fail-on-inconclusive', 'also fail when detect verdict is INCONCLUSIVE'),
  ).action((projectDir: string, opts: { baseline: string; today?: string; failOnInconclusive?: boolean }) => {
    return ctx.run(() => runGuardCheckCommand(projectDir, opts));
  });
}
