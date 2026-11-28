/**
 * CLI registration for Prompt 11 Code Intelligence & Path Planning:
 *   nexus module-graph <projectDir> [--json]
 *   nexus path-plan <projectDir> --from <n> --to <m> [--json]
 */

import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { buildModuleSymbolGraph } from '../intelligence/module-graph.js';
import { compareMigrationPaths } from '../intelligence/path-planner.js';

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
}
