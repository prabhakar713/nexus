import type { CliContext } from '../core/cmd.js';
import { cmdRecipeLint, cmdRecipeNew, cmdRecipeTest } from '../commands/recipe-sdk.js';

export function registerRecipeSdk(ctx: CliContext): void {
  const recipe = ctx.program
    .command('recipe')
    .description('Authoring SDK: scaffold, lint (sandbox purity), and fixture-test declarative or TS migration recipes.');

  ctx.withAudit(
    recipe
      .command('new <id>')
      .description('Scaffold a binding-aware recipe file and Vitest harness.')
      .requiredOption('--out <dir>', 'target directory for generated recipe files'),
  ).action((id: string, opts: { out: string }) => ctx.run(() => cmdRecipeNew(id, opts)));

  ctx.withAudit(
    recipe
      .command('lint <file>')
      .description('Lint a recipe file against NEXUS sandbox, determinism, and binding-awareness rules.'),
  ).action((file: string) => ctx.run(() => cmdRecipeLint(file)));

  ctx.withAudit(
    recipe
      .command('test <specFile>')
      .description('Compile a declarative recipe YAML/JSON spec and run its fixtures + idempotency checks.'),
  ).action((specFile: string) => ctx.run(() => cmdRecipeTest(specFile)));
}
