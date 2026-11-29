/**
 * CLI registration for Prompt 11 Code Intelligence & Path Planning:
 *   nexus module-graph <projectDir> [--json]
 *   nexus path-plan <projectDir> --from <n> --to <m> [--json]
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { buildModuleSymbolGraph } from '../intelligence/module-graph.js';
import { compareMigrationPaths } from '../intelligence/path-planner.js';
import { exploreMigrationCoverage } from '../intelligence/coverage-explorer.js';
import { createDefaultCompatibilityGraph } from '../intelligence/compat-graph.js';
import { runCompatibilityMonitor } from '../intelligence/compat-monitor.js';
import { PortfolioCatalog } from '../portfolio/catalog.js';
import { prioritizePortfolio } from '../portfolio/prioritizer.js';
import { exportPortfolioReport } from '../portfolio/progress.js';

export function registerIntelligence(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('module-graph <projectDir>')
      .description('Build an internal cross-file module and symbol graph (exports, internal edges, cycles, dynamic loads).')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { json?: boolean }) => {
    await ctx.run(async () => {
      const graph = await buildModuleSymbolGraph(path.resolve(projectDir));
      if (opts.json) return { exitCode: 0, stdout: graph };
      const nodeCount = Object.keys(graph.nodes).length;
      const dynCount = Object.values(graph.nodes).reduce((s, n) => s + n.dynamicLoads.length, 0);
      const lines = [
        `NEXUS Module & Symbol Graph — ${graph.dir}`,
        `Files: ${nodeCount} | Internal cycles: ${graph.internalCycles.length} | Dynamic loads: ${dynCount}`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('path-plan <projectDir>')
      .description('Compare sequential LTS hops vs direct jump migration paths using compatibility, native, and dependency evidence.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; json?: boolean }) => {
    await ctx.run(async () => {
      const rep = await compareMigrationPaths(path.resolve(projectDir), Number(opts.from), Number(opts.to));
      if (opts.json) return { exitCode: 0, stdout: rep };
      const lines = [
        `NEXUS Migration Path Comparison — Node ${rep.fromMajor} -> ${rep.toMajor}`,
        `Recommended Mode : ${rep.recommendedMode.toUpperCase()}`,
        `Sequential Hops  : ${rep.sequential.hopCount} (est. ${rep.sequential.estimatedValidationRuns} validation runs)`,
        `Direct Hops      : ${rep.direct.hopCount} (est. ${rep.direct.estimatedValidationRuns} validation runs)`,
        `Rationale:`,
        ...rep.rationale.map((r) => `  - ${r}`),
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('coverage')
      .description('Explore what NEXUS can automate, partially handle, or cannot migrate.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--framework <name>', 'Filter by framework name')
      .option('--pm <pm>', 'Package manager (npm, yarn, pnpm)', 'npm')
      .option('--risk <risk>', 'Filter by recipe risk (low, medium, high)')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { from: string; to: string; framework?: string; pm: string; risk?: 'low' | 'medium' | 'high'; json?: boolean }) => {
    await ctx.run(async () => {
      const report = exploreMigrationCoverage({
        fromMajor: Number(opts.from),
        toMajor: Number(opts.to),
        framework: opts.framework,
        packageManager: opts.pm,
        risk: opts.risk,
      });
      if (opts.json) return { exitCode: 0, stdout: report };
      const lines = [
        `NEXUS Migration Coverage — Node ${opts.from} -> ${opts.to} (${opts.pm})`,
        `Supported Transition : ${report.versionTransition.supported ? 'YES' : 'NO'}`,
        `Automated Recipes    : ${report.automatedRecipes.length}`,
        `Manual/Partial Eco   : ${report.manualOrPartialEcosystem.length}`,
        `Unsupported          : ${report.unsupportedScenarios.length}`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('monitor <snapshotJsonFile>')
      .description('Check an upstream release/deprecation JSON snapshot against NEXUS compatibility knowledge.')
      .option('--max-age-days <days>', 'Max age in days before flagging stale records', '180')
      .option('--json', 'Output as JSON'),
  ).action(async (snapshotJsonFile: string, opts: { maxAgeDays: string; json?: boolean }) => {
    await ctx.run(async () => {
      const raw = JSON.parse(readFileSync(path.resolve(snapshotJsonFile), 'utf8')) as unknown;
      const records = Array.isArray(raw) ? raw : [];
      const report = runCompatibilityMonitor(records, createDefaultCompatibilityGraph(), undefined, {
        maxAgeDays: Number(opts.maxAgeDays),
      });
      if (opts.json) return { exitCode: 0, stdout: report };
      return { exitCode: 0, stdoutText: `${report.summary}\nRequires Approval: ${report.requiresMaintainerApproval}\n` };
    });
  });

  const portfolioCmd = ctx.program
    .command('portfolio')
    .description('Tenant-isolated enterprise portfolio technology summary, prioritization, and redacted export.');

  ctx.withAudit(
    portfolioCmd
      .command('summary <storeFile>')
      .description('Summarize Node.js versions, EOL exposure, frameworks, and dependencies for an org.')
      .requiredOption('--org <orgId>', 'Organization tenant ID')
      .option('--json', 'Output as JSON'),
  ).action(async (storeFile: string, opts: { org: string; json?: boolean }) => {
    await ctx.run(() => {
      const cat = new PortfolioCatalog(path.resolve(storeFile));
      const summary = cat.summarizeTechnologyInventory(opts.org);
      if (opts.json) return { exitCode: 0, stdout: summary };
      return {
        exitCode: 0,
        stdoutText: `Org ${summary.orgId}: ${summary.totalRepos} repos (${summary.unsupportedEolRepos.length} EOL, ${summary.vulnerableDepsCount} vuln deps)\n`,
      };
    });
  });

  ctx.withAudit(
    portfolioCmd
      .command('priorities <storeFile>')
      .description('Compute explainable technical & business modernization priorities for an org.')
      .requiredOption('--org <orgId>', 'Organization tenant ID')
      .option('--json', 'Output as JSON'),
  ).action(async (storeFile: string, opts: { org: string; json?: boolean }) => {
    await ctx.run(() => {
      const cat = new PortfolioCatalog(path.resolve(storeFile));
      const priorities = prioritizePortfolio(cat, opts.org);
      if (opts.json) return { exitCode: 0, stdout: { orgId: opts.org, priorities } };
      const lines = priorities.map((p) => `${p.appId} [${p.bucket}] tech=${p.technicalPriorityScore} biz=${p.businessPriorityScore}`);
      return { exitCode: 0, stdoutText: (lines.length ? lines.join('\n') : 'No applications found.') + '\n' };
    });
  });

  ctx.withAudit(
    portfolioCmd
      .command('export <storeFile>')
      .description('Export redacted portfolio inventory as JSON or CSV (zero source code).')
      .requiredOption('--org <orgId>', 'Organization tenant ID')
      .option('--format <fmt>', 'Export format (json or csv)', 'json'),
  ).action(async (storeFile: string, opts: { org: string; format: string }) => {
    await ctx.run(() => {
      const cat = new PortfolioCatalog(path.resolve(storeFile));
      const fmt = opts.format === 'csv' ? 'csv' : 'json';
      return { exitCode: 0, stdoutText: exportPortfolioReport(cat, opts.org, fmt) };
    });
  });
}
