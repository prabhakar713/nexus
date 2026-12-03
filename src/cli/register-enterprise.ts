/**
 * CLI registration for Prompt 6 Enterprise Hardening commands:
 *   nexus rollback --manifest <file> [--files <rel...>] [--dry-run] [--force] [--json]
 *   nexus quality-gate <projectDir> --from <n> --to <m> [--banking] [--waive <gate:reason...>] [--json]
 *   nexus deploy-check <projectDir> [--to <m>] [--json]
 *   nexus benchmark [dir] --from <n> --to <m> [--json]
 */

import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { executeRollback } from '../enterprise/rollback.js';
import { evaluateMigrationRisk, evaluateQualityGates, type GateWaiver } from '../enterprise/risk-gates.js';
import { assessDeploymentReadiness } from '../enterprise/deployment.js';
import { runBenchmarkSuite } from '../enterprise/benchmark.js';
import { analyzeCompatibility } from '../compat/analyzer.js';
import { planDependencyUpgrade } from '../deps/planner.js';

export function registerEnterprise(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('rollback')
      .description('Restore files from a persistent NEXUS rollback manifest (full or selective), refusing to overwrite post-migration developer edits unless --force.')
      .requiredOption('--manifest <file>', 'Path to rollback-<migrationId>.json')
      .requiredOption('--project <dir>', 'The project directory named in that manifest')
      .option('--files <rel...>', 'Optional subset of relative file paths to restore')
      .option('--dry-run', 'Preview rollback without writing files')
      .option('--force', 'Overwrite even if file was modified after migration')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { manifest: string; project: string; files?: string[]; dryRun?: boolean; force?: boolean; json?: boolean }) => {
    await ctx.run(() => {
      const res = executeRollback(opts.manifest, { files: opts.files, dryRun: opts.dryRun, force: opts.force, projectDir: opts.project });
      const failed = res.errors.length > 0 || res.skippedDeveloperModified.length > 0;
      if (opts.json) return { exitCode: failed ? 1 : 0, stdout: res };
      const lines = [
        `NEXUS Rollback (${res.migrationId})${res.dryRun ? ' [DRY RUN]' : ''}`,
        `  Restored : ${res.restored.length}`,
        `  Skipped (developer modified): ${res.skippedDeveloperModified.length}`,
        `  Errors   : ${res.errors.length}`,
      ];
      return { exitCode: failed ? 1 : 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('quality-gate <projectDir>')
      .description('Evaluate enterprise migration risk and mandatory quality gates with optional audited waivers.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--banking', 'Enable banking-domain approval gate checks')
      .option('--waive <items...>', 'Waive a gate in the form <gate:reason>')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; banking?: boolean; waive?: string[]; json?: boolean }) => {
    await ctx.run(async () => {
      const absDir = path.resolve(projectDir);
      const fromMajor = Number(opts.from);
      const toMajor = Number(opts.to);
      const compat = await analyzeCompatibility(absDir, fromMajor, toMajor);
      const depPlan = await planDependencyUpgrade(absDir, { fromMajor, toMajor, bankingProfile: Boolean(opts.banking) });

      const waivers: GateWaiver[] = (opts.waive ?? []).map((w) => {
        const idx = w.indexOf(':');
        return idx > 0 ? { gate: w.slice(0, idx), reason: w.slice(idx + 1) } : { gate: w, reason: 'Waived via CLI' };
      });

      const risk = evaluateMigrationRisk({
        criticalFindings: compat.summary.critical,
        highFindings: compat.summary.high,
        changedFiles: new Set(compat.findings.map((f) => f.filePath).filter(Boolean)).size,
        v8AbiNativeModules: depPlan.nativeModules.requiresRebuildCount,
        bankingDomainsCount: depPlan.bankingProfile?.domainsDetected.length ?? 0,
        peerConflicts: depPlan.graphSummary.peerConflicts,
      });

      const gateResult = evaluateQualityGates(
        {
          criticalFindings: compat.summary.critical,
          peerConflicts: depPlan.graphSummary.peerConflicts,
          unapprovedBankingDomains: depPlan.bankingProfile?.domainsDetected.length ?? 0,
        },
        waivers,
      );

      if (opts.json) return { exitCode: gateResult.passed ? 0 : 1, stdout: { schema: 1, risk, qualityGates: gateResult } };
      const lines = [
        `NEXUS Quality Gate — Risk: ${risk.level} (score ${risk.score})`,
        ...gateResult.gates.map((g) => `  [${g.status.toUpperCase()}] ${g.gate}: ${g.detail}${g.waiverReason ? ` (waiver: ${g.waiverReason})` : ''}`),
      ];
      return { exitCode: gateResult.passed ? 0 : 1, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('deploy-check <projectDir>')
      .description('Assess container, EC2/VM, PM2, systemd, K8s, and CI/CD deployment readiness and generate staged rollout checklist.')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { to: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await assessDeploymentReadiness(path.resolve(projectDir), Number(opts.to));
      if (opts.json) return { exitCode: 0, stdout: report };
      const lines = [
        `NEXUS Deployment Readiness — Target Node ${report.targetMajor}`,
        `Surfaces detected: ${report.surfaces.length}`,
        ...report.stagedRolloutPlan.map((s) => `  Stage ${s.stage} (${s.environment}): ${s.gate}`),
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('benchmark [dir]')
      .description('Measure real cold/warm timings and memory consumption for NEXUS scan, dependency graph, compat, and dry-run recipes.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--json', 'Output as JSON'),
  ).action(async (dir: string | undefined, opts: { from: string; to: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await runBenchmarkSuite(path.resolve(dir ?? '.'), Number(opts.from), Number(opts.to));
      if (opts.json) return { exitCode: 0, stdout: report };
      const lines = [
        `NEXUS Benchmark (${report.nodeVersion}, ${report.platform}/${report.arch})`,
        ...report.metrics.map((m) => `  ${m.phase.padEnd(22)} cold=${m.coldMs}ms  warm=${m.warmMs}ms  rss=${m.rssMb}MB`),
        `  Total: cold=${report.totalColdMs}ms  warm=${report.totalWarmMs}ms`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });
}
