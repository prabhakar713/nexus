/**
 * CLI registration for Prompt 5 Dependency Graph, Strategy Planner, and Framework Intelligence.
 *
 * Keeps existing `nexus deps <projectDir>` 100% intact while adding:
 *   nexus deps-graph <projectDir> [--json]
 *   nexus deps-plan <projectDir> --from <n> --to <m> [--strategy <minimal|recommended|comprehensive|security>] [--banking] [--advisories <db>] [--json]
 *   nexus frameworks detect <projectDir> [--from <n>] [--to <m>] [--json]
 */

import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { planDependencyUpgrade, type UpgradeStrategy } from '../deps/planner.js';
import { applyDependencyPlan } from '../deps/apply.js';
import { detectFrameworksAndTooling } from '../deps/frameworks.js';
import { analyzeEcosystemDependencies } from '../deps/ecosystem-intel.js';
import { createSnapshotRegistryProvider } from '../deps/snapshot-import.js';

export function registerDepsEngine(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('deps-graph <projectDir>')
      .description('Build a full dependency graph from package.json and lockfile, reporting duplicates, peer conflicts, cycles, and missing entries.')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const report = buildDependencyGraph(path.resolve(projectDir));
      if (opts.json) return { exitCode: report.peerConflicts.length > 0 ? 1 : 0, stdout: report };
      const lines = [
        `NEXUS Dependency Graph — ${report.dir}`,
        `Packages: ${Object.keys(report.nodes).length} | Lockfile v${report.lockfileVersion ?? 'none'} (${report.packageManager})`,
        `Duplicates: ${report.duplicates.length} | Peer conflicts: ${report.peerConflicts.length} | Cycles: ${report.cycles.length} | Missing: ${report.missingFromLockfile.length}`,
      ];
      return { exitCode: report.peerConflicts.length > 0 ? 1 : 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('deps-ecosystem <projectDir>')
      .description('Run multi-version (14..24) ecosystem dependency intelligence, lockfile health, and transitive path analysis.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--snapshot <file>', 'Offline registry snapshot JSON/NDJSON file')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; snapshot?: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await analyzeEcosystemDependencies(path.resolve(projectDir), {
        fromMajor: Number(opts.from),
        targetMajor: Number(opts.to),
        ...(opts.snapshot ? { registryProvider: createSnapshotRegistryProvider(path.resolve(opts.snapshot)) } : {}),
      });
      const hasIncompat = report.summary.incompatible > 0;
      if (opts.json) return { exitCode: hasIncompat ? 1 : 0, stdout: report };
      const summary = [
        `NEXUS Ecosystem Dependency Intelligence — Node ${report.fromMajor} -> ${report.targetMajor}`,
        `Packages: ${report.summary.totalPackages} | Verified: ${report.summary.verifiedCompatible} | Incompatible: ${report.summary.incompatible} | Unknown: ${report.summary.unknownCompatibility}`,
        `Native modules: ${report.summary.nativeModules} | Lockfile consistent: ${report.lockfileHealth.consistent}`,
      ].join('\n');
      return { exitCode: hasIncompat ? 1 : 0, stdoutText: summary + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('deps-plan <projectDir>')
      .description('Generate a dry-run, strategy-driven dependency & framework upgrade plan with approval gates.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--strategy <strategy>', 'minimal | recommended | comprehensive | security', 'recommended')
      .option('--banking', 'Enable enterprise banking microservice approval gates')
      .option('--advisories <db>', 'Optional offline OSV advisory DB JSON file')
      .option('--write', 'Apply approved package.json updates atomically')
      .option('--approve', 'Explicitly approve dependency and banking gates for --write')
      .option('--regenerate-lockfile', 'Run npm install --package-lock-only --ignore-scripts after --write')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; strategy: string; banking?: boolean; advisories?: string; write?: boolean; approve?: boolean; regenerateLockfile?: boolean; json?: boolean }) => {
    await ctx.run(async () => {
      const absDir = path.resolve(projectDir);
      const plan = await planDependencyUpgrade(absDir, {
        fromMajor: Number(opts.from),
        toMajor: Number(opts.to),
        strategy: opts.strategy as UpgradeStrategy,
        bankingProfile: Boolean(opts.banking),
        advisoryDb: opts.advisories,
      });
      if (opts.write) {
        const applied = applyDependencyPlan(absDir, plan, {
          write: true,
          approve: Boolean(opts.approve),
          regenerateLockfile: Boolean(opts.regenerateLockfile),
        });
        if (opts.json) return { exitCode: applied.refused ? 2 : 0, stdout: { plan, applied } };
        return {
          exitCode: applied.refused ? 2 : 0,
          stdoutText: (applied.refused ? `Refused: ${applied.refusalReason}` : `Applied package.json updates (lockfile regenerated: ${applied.regeneratedLockfile})`) + '\n',
        };
      }
      if (opts.json) return { exitCode: 0, stdout: plan };
      const lines = [
        `NEXUS Dependency Upgrade Plan — Node ${plan.fromMajor} -> ${plan.toMajor} (${plan.strategy})`,
        `Recommendations: ${plan.recommendations.length} | Approval gates: ${plan.approvalGates.length}`,
        `Proposed engines.node: ${plan.dryRunManifestPatch.enginesNode}`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  const fwCmd = ctx.program.command('frameworks').description('Detect and evaluate Node.js web frameworks and build/test tooling.');
  ctx.withAudit(
    fwCmd
      .command('detect <projectDir>')
      .description('Detect frameworks and build/test tooling from manifests and source imports.')
      .option('--from <major>', 'Optional source Node.js major')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from?: string; to: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await detectFrameworksAndTooling(
        path.resolve(projectDir),
        opts.from ? Number(opts.from) : null,
        Number(opts.to),
      );
      if (opts.json) return { exitCode: 0, stdout: report };
      const lines = report.detected.map(
        (d) => `${d.displayName.padEnd(14)} ${(d.installedVersion ?? d.declaredRange ?? 'unknown').padEnd(12)} [${d.status}] ${d.linkedRecipes.join(', ')}`,
      );
      return { exitCode: 0, stdoutText: (lines.length > 0 ? lines.join('\n') : 'No known frameworks detected.') + '\n' };
    });
  });
}
