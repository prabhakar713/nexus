/**
 * CLI registration for Prompt 9 Autonomous Diagnostics & Failure Classification:
 *   nexus diagnose <projectDir> --from <n> --to <m> [--banking] [--md-out <file>] [--json]
 *   nexus classify-failure --message <text> [--json]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { runAutonomousDiagnostics, renderDiagnosticsMarkdown } from '../healing/diagnostics.js';
import { classifyFailure } from '../healing/failure-classifier.js';
import { runValidationPipeline } from '../healing/validation-pipeline.js';
import { runInventory } from '../commands/inventory.js';
import type { InventorySnapshotLike } from '../inventory/compare.js';
import { detectInDir } from '../detect/index.js';
import { analyzeDependencyIntelligence } from '../deps/intelligence.js';
import { discoverEnterpriseInventory } from '../enterprise/multi-service.js';
import { analyzeDatabaseCloudAndApis } from '../intelligence/infra-db-analyzer.js';
import { analyzeKafkaArchitecture } from '../intelligence/kafka-analyzer.js';
import { analyzeTypeScriptAndModules } from '../intelligence/ts-module-analyzer.js';
import { buildEnterpriseRecommendations, filterRecommendations, type RecommendationRisk } from '../intelligence/recommendation-engine.js';
import { planMigration } from '../kb/index.js';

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

  ctx.withAudit(
    ctx.program
      .command('recommend <projectDir>')
      .description('Generate evidence-backed Node.js 24 migration recommendations (dependencies, frameworks, Kafka, APIs, TypeScript, runtime).')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--criticality <level>', 'Filter by criticality (critical|high|medium|low)')
      .option('--framework <name>', 'Filter by framework name')
      .option('--kafka', 'Filter to Kafka recommendations only')
      .option('--api', 'Filter to API/infrastructure recommendations only')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; criticality?: string; framework?: string; kafka?: boolean; api?: boolean; json?: boolean }) => {
    await ctx.run(async () => {
      const absDir = path.resolve(projectDir);
      const fromMajor = Number(opts.from);
      const toMajor = Number(opts.to);
      const [detect, depsIntel, kafka, apiAndInfra] = await Promise.all([
        detectInDir(absDir),
        analyzeDependencyIntelligence(absDir, fromMajor, toMajor),
        analyzeKafkaArchitecture(absDir),
        analyzeDatabaseCloudAndApis(absDir),
      ]);
      const report = buildEnterpriseRecommendations({
        fromMajor,
        toMajor,
        inventory: discoverEnterpriseInventory(absDir, toMajor),
        depsIntel,
        detect,
        kbPlan: planMigration(fromMajor, toMajor),
        kafka,
        apiAndInfra,
        tsModule: analyzeTypeScriptAndModules(absDir, toMajor),
      });
      const filtered = filterRecommendations(report, {
        criticality: opts.criticality as RecommendationRisk | undefined,
        framework: opts.framework,
        kafka: Boolean(opts.kafka),
        api: Boolean(opts.api),
      });
      const out = { ...report, totalRecommendations: filtered.length, recommendations: filtered };
      if (opts.json) return { exitCode: 0, stdout: out };
      const lines = filtered.map(
        (r) => `[${r.id}] (${r.riskLevel.toUpperCase()}) ${r.problem} — ${r.recommendedFix} [${r.automationAvailability ?? (r.automationAvailable ? 'auto' : 'manual')}]`,
      );
      return { exitCode: 0, stdoutText: (lines.length ? lines.join('\n') : 'No recommendations found.') + '\n' };
    });
  });

  ctx.withAudit(
    ctx.program
      .command('pipeline-validate <projectDir>')
      .description('Run the unified validation pipeline (syntax, typecheck, deps, scripts, runtime, Helm/K8s, inventory diff, and strict status model).')
      .option('--from <major>', 'Source Node.js major', '18')
      .option('--to <major>', 'Target Node.js major', '24')
      .option('--execute-scripts', 'Execute npm run lint/test/build scripts when present')
      .option('--runtime-entry <file>', 'Run runtime startup probe against entry file')
      .option('--baseline-inventory <file>', 'Compare against baseline inventory JSON snapshot')
      .option('--json', 'Output as JSON'),
  ).action(async (projectDir: string, opts: { from: string; to: string; executeScripts?: boolean; runtimeEntry?: string; baselineInventory?: string; json?: boolean }) => {
    await ctx.run(async () => {
      const absDir = path.resolve(projectDir);
      const baselineInventory = opts.baselineInventory
        ? (JSON.parse(readFileSync(path.resolve(opts.baselineInventory), 'utf8')) as InventorySnapshotLike)
        : undefined;
      const currentInventory = baselineInventory
        ? (runInventory({ dir: absDir, format: 'json' }).stdout as InventorySnapshotLike)
        : undefined;
      const report = await runValidationPipeline(absDir, {
        fromMajor: Number(opts.from),
        targetMajor: Number(opts.to),
        executeScripts: Boolean(opts.executeScripts),
        ...(opts.runtimeEntry ? { runtimeEntry: opts.runtimeEntry } : {}),
        ...(baselineInventory && currentInventory ? { baselineInventory, currentInventory } : {}),
      });
      const exitCode = report.migrationStatus.status === 'BLOCKED' || !report.overallPassed ? 1 : 0;
      if (opts.json) return { exitCode, stdout: report };
      const lines = [
        `Migration Status: ${report.migrationStatus.status} (overallPassed=${report.overallPassed})`,
        ...report.stages.map((s) => `  [${s.status}] ${s.stage}: ${s.detail}`),
        ...(report.unresolvedBlockers.length ? [`Blockers: ${report.unresolvedBlockers.join(' | ')}`] : []),
        ...(report.manualVerificationRequired.length ? [`Manual Review: ${report.manualVerificationRequired.join(' | ')}`] : []),
      ];
      return { exitCode, stdoutText: lines.join('\n') + '\n' };
    });
  });
}
