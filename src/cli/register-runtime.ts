/**
 * CLI registration for Prompt 13 Runtime Observability & Post-Migration Verification:
 *   nexus runtime-verify <entryFile> [--node <bin>] [--timeout-ms <ms>] [--json]
 *   nexus runtime-compare --baseline <file> --target <file> [--json]
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { verifyRuntimeExecution, type RuntimeMetricsSnapshot } from '../runtime/verifier.js';
import { compareRuntimeBaselines } from '../runtime/regression.js';
import { runIsolatedValidationPipeline } from '../runtime/validation-orchestrator.js';

export function registerRuntime(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('runtime-verify <entryFile>')
      .description('Execute an entry script in an isolated token-stripped environment, collect Node.js metrics, and detect startup/rejection/shutdown failures.')
      .option('--node <bin>', 'Node.js binary path', process.execPath)
      .option('--timeout-ms <ms>', 'Execution timeout in milliseconds', '5000')
      .option('--json', 'Output as JSON'),
  ).action(async (entryFile: string, opts: { node: string; timeoutMs: string; json?: boolean }) => {
    await ctx.run(async () => {
      const res = await verifyRuntimeExecution({
        entryFile: path.resolve(entryFile),
        nodeBin: opts.node,
        timeoutMs: Number(opts.timeoutMs),
      });
      const exitCode = res.status === 'passed' ? 0 : res.status === 'inconclusive' ? 2 : 1;
      if (opts.json) return { exitCode, stdout: res };
      const lines = [
        `NEXUS Runtime Verify — ${res.status.toUpperCase()}`,
        `  Entry    : ${res.entryFile}`,
        `  Startup  : ${res.metrics.startupMs}ms | RSS: ${res.metrics.rssMb}MB`,
        ...(res.failureCategory ? [`  Failure  : ${res.failureCategory}`] : []),
      ];
      return { exitCode, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('runtime-compare')
      .description('Compare baseline vs target runtime metrics JSON snapshots and detect regressions vs measurement noise.')
      .requiredOption('--baseline <file>', 'Baseline metrics JSON file')
      .requiredOption('--target <file>', 'Target metrics JSON file')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { baseline: string; target: string; json?: boolean }) => {
    await ctx.run(() => {
      const b = JSON.parse(readFileSync(path.resolve(opts.baseline), 'utf8')) as RuntimeMetricsSnapshot;
      const t = JSON.parse(readFileSync(path.resolve(opts.target), 'utf8')) as RuntimeMetricsSnapshot;
      const rep = compareRuntimeBaselines(b, t);
      const exitCode = rep.overallStatus === 'passed' ? 0 : rep.overallStatus === 'inconclusive' ? 2 : 1;
      if (opts.json) return { exitCode, stdout: rep };
      const lines = [
        `NEXUS Runtime Comparison — ${rep.overallStatus.toUpperCase()}`,
        ...rep.deltas.map((d) => `  ${d.metric.padEnd(18)} base=${d.baseline} target=${d.target} [${d.verdict}]`),
      ];
      return { exitCode, stdoutText: lines.join('\n') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('runtime-validate <projectDir>')
      .description('Run the 15-stage isolated runtime validation pipeline (Docker or isolated host) across Node 14..24.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--provider <provider>', 'docker | isolated-host', 'docker')
      .option('--entry <file>', 'Optional entry file for runtime smoke + health check')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; provider: 'docker' | 'isolated-host'; entry?: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await runIsolatedValidationPipeline(path.resolve(projectDir), {
        fromMajor: Number(opts.from),
        targetMajor: Number(opts.to),
        provider: opts.provider,
        ...(opts.entry ? { entryFile: opts.entry } : {}),
      });
      const exitCode = report.overallOutcome === 'passed' ? 0 : report.overallOutcome === 'environment-failure' ? 2 : 1;
      if (opts.json) return { exitCode, stdout: report };
      return {
        exitCode,
        stdoutText: `NEXUS Isolated Validation (${report.sourceRuntime} -> ${report.targetRuntime}): ${report.overallOutcome.toUpperCase()}\n`,
      };
    });
  });
}
