/**
 * CLI registration for `nexus recipes` command group.
 *
 * Keeps bare `nexus recipes` 100% backward-compatible (outputs `allRecipeMetas()` JSON),
 * while adding sub-commands:
 *   nexus recipes list [--category <cat>] [--json]
 *   nexus recipes search --query <q> [--category <cat>] [--json]
 *   nexus recipes explain <id> [--json]
 *   nexus recipes conflicts [dir] --from <n> --to <m> [--json]
 */

import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { allRecipeMetas, selectRecipesForTransition } from '../recipes/all.js';
import { getRecipeCatalog, type RecipeCategory } from '../recipes/catalog.js';
import { detectRecipeConflicts } from '../core/recipe-conflicts.js';

export function registerRecipes(ctx: CliContext): void {
  const cmd = ctx.withAudit(
    ctx.program
      .command('recipes')
      .description('List, search, explain, and check conflicts across available migration recipes.'),
  ).action(async () => {
    await ctx.run(() => ({ exitCode: 0, stdout: allRecipeMetas() }));
  });

  ctx.withAudit(
    cmd
      .command('list')
      .description('List recipes from the RecipeCatalog, optionally filtered by category.')
      .option('--category <category>', 'Filter by category: runtime, core-api, js-ts, dependency, framework, config, composite')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { category?: string; json?: boolean }) => {
    await ctx.run(() => {
      const cat = getRecipeCatalog();
      const entries = cat.list(opts.category as RecipeCategory | undefined);
      if (opts.json) return { exitCode: 0, stdout: { schema: 1, count: entries.length, recipes: entries } };
      const lines = entries.map((e) => `${e.id.padEnd(36)} ${e.category.padEnd(10)} Node>=${String(e.appliesTo).padEnd(3)} ${e.name}`);
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    cmd
      .command('search')
      .description('Search recipes by keyword, module, framework, or detect rule ID.')
      .requiredOption('--query <text>', 'Search query')
      .option('--category <category>', 'Optional category filter')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { query: string; category?: string; json?: boolean }) => {
    await ctx.run(() => {
      const cat = getRecipeCatalog();
      const matches = cat.search(opts.query, opts.category as RecipeCategory | undefined);
      if (opts.json) return { exitCode: 0, stdout: { schema: 1, query: opts.query, matches } };
      if (matches.length === 0) return { exitCode: 0, stdoutText: `No recipes matched "${opts.query}".\n` };
      const lines = matches.map((e) => `${e.id.padEnd(36)} [${e.category}] ${e.description.slice(0, 80)}`);
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    cmd
      .command('explain <id>')
      .description('Explain a recipe, its preconditions, detect rule links, docs URL, and known limitations.')
      .option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const cat = getRecipeCatalog();
      const entry = cat.explain(id);
      if (!entry) {
        return { exitCode: 2, stderr: [`Unknown recipe "${id}". Run "nexus recipes list" to see available recipes.`] };
      }
      if (opts.json) return { exitCode: 0, stdout: { schema: 1, recipe: entry } };
      const lines = [
        `ID          : ${entry.id}`,
        `Name        : ${entry.name}`,
        `Category    : ${entry.category} (${entry.kind})`,
        `Applies At  : Node ${entry.appliesTo}`,
        `Risk        : ${entry.risk}${entry.bankingSensitive ? ' (banking-sensitive)' : ''}`,
        `Docs        : ${entry.docsUrl}`,
        `Description : ${entry.description}`,
        ...(entry.detectRuleIds.length > 0 ? [`Detect Rules: ${entry.detectRuleIds.join(', ')}`] : []),
        ...(entry.children ? [`Children    : ${entry.children.join(', ')}`] : []),
        `Limitations :`,
        ...entry.limitations.map((l) => `  - ${l}`),
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    cmd
      .command('conflicts [dir]')
      .description('Detect recipe composition cycles, duplicates, or AST edit-range overlaps before running.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--json', 'Output as JSON'),
  ).action(async (dir: string | undefined, opts: { from: string; to: string; json?: boolean }) => {
    await ctx.run(async () => {
      const from = Number(opts.from);
      const to = Number(opts.to);
      const selected = selectRecipesForTransition(from, to, { includeConfig: true }).map((r) => r.id);
      const report = await detectRecipeConflicts(selected, dir ? path.resolve(dir) : undefined);
      if (opts.json) return { exitCode: report.hasConflicts ? 1 : 0, stdout: report };
      const msg = report.hasConflicts
        ? report.conflicts.map((c) => `[${c.kind}] ${c.message}`).join('\n')
        : `No recipe conflicts found across ${report.expandedIds.length} recipes.`;
      return { exitCode: report.hasConflicts ? 1 : 0, stdoutText: msg + '\n' };
    });
  });
}
