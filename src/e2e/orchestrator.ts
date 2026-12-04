/**
 * Automated End-to-End Migration Test Orchestrator (Task 9 Phase 10).
 *
 * Discovers runtimes, prepares isolated copies, executes baseline -> scan ->
 * recommend -> score -> fix -> target validation -> regression comparison ->
 * final report, stores optional artifacts, and cleans up temp workspaces.
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runRecipes, type RunReport } from '../core/runner.js';
import { RECIPES } from '../recipes/index.js';
import { redactSecrets } from '../core/egress.js';
import { buildEnterpriseMigrationReport, type EnterpriseMigrationReport } from '../reporting/intelligence-report.js';
import { cleanupIsolatedWorkspace, copyToIsolatedWorkspace } from '../runtime/isolated-runner.js';
import {
  compareMigrationBehavior,
  type BehaviorDimensionSnapshot,
  type MigrationRegressionComparison,
  type RuntimeBehaviorSnapshot,
} from './regression-comparator.js';
import { discoverNodeRuntimes, type DiscoveredRuntime, type SupportedNodeMajor } from './runtime-discovery.js';

export interface E2eScenarioSpec {
  id: string;
  fixtureDir: string;
  fromMajor: SupportedNodeMajor;
  toMajor: SupportedNodeMajor;
  applyFixes?: boolean;
  approveFixes?: boolean;
  httpCheck?: {
    entryFile: string;
    healthPath: string;
  };
  timeoutMs?: number;
}

export type E2eScenarioOutcome =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'environment-failure'
  | 'timed-out'
  | 'inconclusive';

export interface E2eScenarioResult {
  scenarioId: string;
  fromMajor: SupportedNodeMajor;
  toMajor: SupportedNodeMajor;
  outcome: E2eScenarioOutcome;
  durationMs: number;
  baselineSnapshot?: RuntimeBehaviorSnapshot;
  targetSnapshot?: RuntimeBehaviorSnapshot;
  regressionComparison?: MigrationRegressionComparison;
  runReport?: RunReport;
  preMigrationReport?: EnterpriseMigrationReport;
  postMigrationReport?: EnterpriseMigrationReport;
  logs: string[];
  error?: string;
}

export interface ConsolidatedE2eReport {
  schema: 1;
  generatedAt: string;
  availableRuntimes: SupportedNodeMajor[];
  unavailableRuntimes: SupportedNodeMajor[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    environmentFailures: number;
    timedOut: number;
    inconclusive: number;
  };
  results: E2eScenarioResult[];
}

function runScriptWithNode(
  binPath: string,
  cwd: string,
  args: string[],
  timeoutMs: number,
): BehaviorDimensionSnapshot {
  try {
    execFileSync(binPath, args, {
      cwd,
      timeout: timeoutMs,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 'passed', exitCode: 0 };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    return { status: 'failed', exitCode: 1, detail: msg.slice(0, 500) };
  }
}

async function probeHttpServer(
  binPath: string,
  cwd: string,
  entryFile: string,
  healthPath: string,
  timeoutMs: number,
): Promise<{ startup: BehaviorDimensionSnapshot; http: BehaviorDimensionSnapshot; shutdown: BehaviorDimensionSnapshot }> {
  return new Promise((resolve) => {
    const child = spawn(binPath, [entryFile], {
      cwd,
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve({
        startup: { status: 'failed', detail: 'Server startup timed out' },
        http: { status: 'not-run' },
        shutdown: { status: 'failed', detail: 'Timed out' },
      });
    }, timeoutMs);

    let buf = '';
    child.stdout?.on('data', async (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const line = buf.split('\n').find((l) => l.includes('"listening"'));
      if (!line || settled) return;
      try {
        const parsed = JSON.parse(line) as { port: number };
        const res = await fetch(`http://127.0.0.1:${parsed.port}${healthPath}`);
        const ok = res.status === 200;
        clearTimeout(timer);
        settled = true;
        child.kill('SIGTERM');
        resolve({
          startup: { status: 'passed', exitCode: 0 },
          http: ok ? { status: 'passed', exitCode: 200 } : { status: 'failed', exitCode: res.status },
          shutdown: { status: 'passed', exitCode: 0 },
        });
      } catch (err) {
        clearTimeout(timer);
        settled = true;
        child.kill('SIGKILL');
        resolve({
          startup: { status: 'passed', exitCode: 0 },
          http: { status: 'failed', detail: err instanceof Error ? err.message : String(err) },
          shutdown: { status: 'failed' },
        });
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      clearTimeout(timer);
      settled = true;
      resolve({
        startup: { status: 'environment-failure', detail: err.message },
        http: { status: 'not-run' },
        shutdown: { status: 'not-run' },
      });
    });
  });
}

async function captureBehavior(
  runtime: DiscoveredRuntime,
  workDir: string,
  spec: E2eScenarioSpec,
): Promise<RuntimeBehaviorSnapshot> {
  if (!runtime.available || !runtime.binPath) {
    const envFail: BehaviorDimensionSnapshot = { status: 'environment-failure', detail: runtime.unavailableReason };
    return {
      major: runtime.major,
      build: { status: 'not-run' },
      unitTests: envFail,
      integrationTests: { status: 'not-run' },
      startup: envFail,
      httpEndpoint: { status: 'not-run' },
      moduleLoading: { status: 'not-run' },
      runtimeExceptions: 0,
      unhandledRejections: 0,
      gracefulShutdown: { status: 'not-run' },
    };
  }

  const timeoutMs = spec.timeoutMs ?? 10_000;
  const pkgPath = path.join(workDir, 'package.json');
  const pkg = existsSync(pkgPath)
    ? (JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string>; main?: string })
    : {};

  let unitTests: BehaviorDimensionSnapshot = { status: 'not-run' };
  if (pkg.scripts?.test && existsSync(path.join(workDir, 'test.js'))) {
    unitTests = runScriptWithNode(runtime.binPath, workDir, ['test.js'], timeoutMs);
  } else if (pkg.scripts?.test && pkg.main && existsSync(path.join(workDir, pkg.main))) {
    unitTests = runScriptWithNode(runtime.binPath, workDir, [pkg.main], timeoutMs);
  }

  let startup: BehaviorDimensionSnapshot = { status: 'not-run' };
  let httpEndpoint: BehaviorDimensionSnapshot = { status: 'not-run' };
  let gracefulShutdown: BehaviorDimensionSnapshot = { status: 'not-run' };
  if (spec.httpCheck && existsSync(path.join(workDir, spec.httpCheck.entryFile))) {
    const probed = await probeHttpServer(
      runtime.binPath,
      workDir,
      spec.httpCheck.entryFile,
      spec.httpCheck.healthPath,
      timeoutMs,
    );
    startup = probed.startup;
    httpEndpoint = probed.http;
    gracefulShutdown = probed.shutdown;
  }

  return {
    major: runtime.major,
    build: { status: 'not-run' },
    unitTests,
    integrationTests: { status: 'not-run' },
    startup,
    httpEndpoint,
    moduleLoading: unitTests.status === 'passed' ? { status: 'passed' } : { status: 'not-run' },
    runtimeExceptions: 0,
    unhandledRejections: 0,
    gracefulShutdown,
  };
}

export async function runE2eScenario(
  spec: E2eScenarioSpec,
  discovery = discoverNodeRuntimes(),
): Promise<E2eScenarioResult> {
  const started = Date.now();
  const logs: string[] = [];
  const sourceRt = discovery.runtimes[spec.fromMajor];
  const targetRt = discovery.runtimes[spec.toMajor];

  if (!sourceRt.available || !targetRt.available) {
    return {
      scenarioId: spec.id,
      fromMajor: spec.fromMajor,
      toMajor: spec.toMajor,
      outcome: 'environment-failure',
      durationMs: Date.now() - started,
      logs: [`Missing runtime: source=${sourceRt.available}, target=${targetRt.available}`],
      error: !sourceRt.available ? sourceRt.unavailableReason : targetRt.unavailableReason,
    };
  }

  const workDir = copyToIsolatedWorkspace(spec.fixtureDir);
  try {
    logs.push(`Isolated workspace: ${workDir}`);
    const baselineSnapshot = await captureBehavior(sourceRt, workDir, spec);
    const preMigrationReport = await buildEnterpriseMigrationReport(workDir, {
      fromMajor: spec.fromMajor,
      targetMajor: spec.toMajor,
    });

    let runReport: RunReport | undefined;
    if (spec.applyFixes) {
      runReport = await runRecipes(workDir, RECIPES.map((r) => r.id), {
        write: spec.approveFixes !== false,
        force: true,
      });
      logs.push(`Recipes applied: ${runReport.changed.reduce((acc, c) => acc + c.edits, 0)}`);
    }

    const targetSnapshot = await captureBehavior(targetRt, workDir, spec);
    const regressionComparison = compareMigrationBehavior(baselineSnapshot, targetSnapshot);
    const postMigrationReport = await buildEnterpriseMigrationReport(workDir, {
      fromMajor: spec.fromMajor,
      targetMajor: spec.toMajor,
    });

    const outcome: E2eScenarioOutcome =
      regressionComparison.overallClassification === 'migration-regression'
        ? 'failed'
        : regressionComparison.overallClassification === 'environment-related-failure'
          ? 'environment-failure'
          : regressionComparison.overallClassification === 'inconclusive'
            ? 'inconclusive'
            : 'passed';

    return {
      scenarioId: spec.id,
      fromMajor: spec.fromMajor,
      toMajor: spec.toMajor,
      outcome,
      durationMs: Date.now() - started,
      baselineSnapshot,
      targetSnapshot,
      regressionComparison,
      runReport,
      preMigrationReport,
      postMigrationReport,
      logs: logs.map((l) => redactSecrets(l)),
    };
  } finally {
    cleanupIsolatedWorkspace(workDir);
  }
}

export async function runE2eOrchestration(
  scenarios: E2eScenarioSpec[],
  opts: { concurrency?: number; artifactDir?: string; extraRuntimeDirs?: string[] } = {},
): Promise<ConsolidatedE2eReport> {
  const discovery = discoverNodeRuntimes(opts.extraRuntimeDirs);
  const concurrency = Math.max(1, opts.concurrency ?? 2);
  const results: E2eScenarioResult[] = [];

  for (let i = 0; i < scenarios.length; i += concurrency) {
    const batch = scenarios.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map((s) => runE2eScenario(s, discovery)));
    results.push(...batchResults);
  }

  const report: ConsolidatedE2eReport = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    availableRuntimes: discovery.availableMajors,
    unavailableRuntimes: discovery.unavailableMajors,
    summary: {
      total: results.length,
      passed: results.filter((r) => r.outcome === 'passed').length,
      failed: results.filter((r) => r.outcome === 'failed').length,
      skipped: results.filter((r) => r.outcome === 'skipped').length,
      environmentFailures: results.filter((r) => r.outcome === 'environment-failure').length,
      timedOut: results.filter((r) => r.outcome === 'timed-out').length,
      inconclusive: results.filter((r) => r.outcome === 'inconclusive').length,
    },
    results,
  };

  if (opts.artifactDir) {
    mkdirSync(opts.artifactDir, { recursive: true });
    writeFileSync(path.join(opts.artifactDir, 'e2e-report.json'), JSON.stringify(report, null, 2));
  }

  return report;
}
