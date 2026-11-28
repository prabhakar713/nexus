/**
 * CLI registration for Prompt 9 Autonomous Diagnostics & Failure Classification:
 *   nexus diagnose <projectDir> --from <n> --to <m> [--banking] [--md-out <file>] [--json]
 *   nexus classify-failure --message <text> [--json]
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { runAutonomousDiagnostics, renderDiagnosticsMarkdown } from '../healing/diagnostics.js';
import { classifyFailure } from '../healing/failure-classifier.js';

export function registerHealing(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('diagnose <projectDir>')
      .description('Run autonomous migration diagnostics combining environment scan, compat rules, dependency/framework analysis, conflicts, and risk.')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--banking', 'Enable enterprise banking profile checks')
      .option('--md-out <file>', 'Write Markdown explainability report to file')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; banking?: boolean; mdOut?: string; json?: boolean }) => {
    await ctx.run(async () => {
      const report = await runAutonomousDiagnostics(path.resolve(projectDir), Number(opts.from), Number(opts.to), {
        bankingProfile: Boolean(opts.banking),
      });
      if (opts.mdOut) {
        const outAbs = path.resolve(opts.mdOut);
        mkdirSync(path.dirname(outAbs), { recursive: true });
        writeFileSync(outAbs, renderDiagnosticsMarkdown(report), 'utf8');
      }
      if (opts.json) return { exitCode: 0, stdout: report };
      return { exitCode: 0, stdoutText: renderDiagnosticsMarkdown(report) };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('classify-failure')
      .description('Classify a migration error or diagnostic message into a root-cause category with recommended remediation.')
      .requiredOption('--message <text>', 'Error message to classify')
      .option('--json', 'Output as JSON'),
  ).action(async (opts: { message: string; json?: boolean }) => {
    await ctx.run(() => {
      const analysis = classifyFailure(opts.message);
      if (opts.json) return { exitCode: 0, stdout: analysis };
      const lines = [
        `Category   : ${analysis.category}`,
        `Root Cause : ${analysis.rootCause}`,
        `Fix        : ${analysis.recommendedFix}`,
        `Retryable  : ${analysis.retryable ? 'Yes' : 'No'}`,
      ];
      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });
}
