/**
 * 8-Stage Validation & Quality Gate Pipeline (Phase 8).
 *
 * Explicitly separates:
 *   - transformationCompleted
 *   - syntaxPassed
 *   - typeCheckPassed
 *   - dependencyIntegrityPassed
 *   - frameworkCompatPassed
 *   - lintPassed
 *   - testsPassed
 *   - buildPassed
 *   - runtimeValidationPassed
 *
 * Never marks a migration successful merely because AST transformations completed.
 */

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { resolveSpawn } from '../core/spawn.js';
import { syntaxDiagnostics } from '../core/edit.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { detectFrameworksAndTooling } from '../deps/frameworks.js';
import { evaluateQualityGates, type GateWaiver, type QualityGateResult } from '../enterprise/risk-gates.js';
import { analyzeDatabaseCloudAndApis, type DiscoveredApiRoute, type InfraDbAndApiReport } from '../intelligence/infra-db-analyzer.js';
import { analyzeKafkaArchitecture, type KafkaArchitectureReport } from '../intelligence/kafka-analyzer.js';
import { verifyRuntimeExecution } from '../runtime/verifier.js';
import type { PluginExtensionHost } from '../plugins/extension-host.js';
import { analyzeHelmAndK8s, type HelmK8sReport } from '../scanner/helm-analyzer.js';
import {
  compareInventoryBaselines,
  type InventoryBaselineDiff,
  type InventorySnapshotLike,
} from '../inventory/compare.js';
import {
  evaluateMigrationStatus,
  type CheckOutcome,
  type MandatoryCheckRecord,
  type MigrationStatusEvaluation,
} from '../reporting/status-model.js';

export type ValidationStageKey =
  | 'syntax'
  | 'typecheck'
  | 'dependencies'
  | 'framework'
  | 'lint'
  | 'tests'
  | 'build'
  | 'runtime';

export interface PipelineStageOutcome {
  stage: ValidationStageKey;
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
}

export type MigrationLifecycleState =
  | 'ANALYSIS_COMPLETED'
  | 'MIGRATION_PLANNED'
  | 'MIGRATION_APPLIED'
  | 'VALIDATION_PASSED'
  | 'VALIDATION_FAILED'
  | 'REQUIRES_MANUAL_INTERVENTION'
  | 'ROLLED_BACK';

export function resolveMigrationLifecycleState(input: {
  rolledBack?: boolean;
  requiresManualIntervention?: boolean;
  transformationCompleted?: boolean;
  overallPassed?: boolean;
  plannedOnly?: boolean;
  analysisOnly?: boolean;
}): MigrationLifecycleState {
  if (input.rolledBack) return 'ROLLED_BACK';
  if (input.analysisOnly) return 'ANALYSIS_COMPLETED';
  if (input.plannedOnly) return 'MIGRATION_PLANNED';
  if (!input.transformationCompleted) return 'VALIDATION_FAILED';
  if (input.overallPassed === false) return 'VALIDATION_FAILED';
  if (input.requiresManualIntervention) return 'REQUIRES_MANUAL_INTERVENTION';
  if (input.overallPassed === true) return 'VALIDATION_PASSED';
  return 'MIGRATION_APPLIED';
}

export type EnterpriseValidationStatus =
  | 'passed'
  | 'failed'
  | 'warning'
  | 'not-evaluated'
  | 'requires-manual-verification';

export interface MigrationValidationPipelineReport {
  schema: 1;
  dir: string;
  targetMajor: number;
  lifecycleState: MigrationLifecycleState;
  transformationCompleted: boolean;
  syntaxPassed: boolean;
  typeCheckPassed: boolean;
  dependencyIntegrityPassed: boolean;
  frameworkCompatPassed: boolean;
  lintPassed: boolean;
  testsPassed: boolean;
  buildPassed: boolean;
  runtimeValidationPassed: boolean;
  overallPassed: boolean;
  stages: PipelineStageOutcome[];
  qualityGates: QualityGateResult;
  statusBreakdown: Array<{ area: string; status: EnterpriseValidationStatus; evidence: string }>;
  unresolvedBlockers: string[];
  manualVerificationRequired: string[];
  kafkaReport?: KafkaArchitectureReport;
  apiAndInfraReport?: InfraDbAndApiReport;
  missingRoutes?: DiscoveredApiRoute[];
  helmK8sReport?: HelmK8sReport;
  inventoryDiff?: InventoryBaselineDiff;
  migrationStatus: MigrationStatusEvaluation;
}

function hasScript(pkgJson: Record<string, unknown>, name: string): boolean {
  const scripts = pkgJson.scripts as Record<string, unknown> | undefined;
  return Boolean(scripts && typeof scripts[name] === 'string' && scripts[name].trim().length > 0);
}

function runNpmScript(dir: string, script: string): { ok: boolean; detail: string } {
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const spec = resolveSpawn(npmBin, ['run', script]);
  const r = spawnSync(spec.command, spec.args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
    shell: false,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
  });
  return {
    ok: r.status === 0,
    detail: r.status === 0 ? `npm run ${script} passed` : `npm run ${script} failed (exit ${r.status})`,
  };
}

export async function runValidationPipeline(
  dir: string,
  opts: {
    targetMajor?: number;
    fromMajor?: number;
    transformationCompleted?: boolean;
    executeScripts?: boolean;
    runtimeEntry?: string;
    waivers?: GateWaiver[];
    extensionHost?: PluginExtensionHost;
    baselineRoutes?: DiscoveredApiRoute[];
    baselineInventory?: InventorySnapshotLike;
    currentInventory?: InventorySnapshotLike;
    criticalFindingsCount?: number;
  } = {},
): Promise<MigrationValidationPipelineReport> {
  const absDir = path.resolve(dir);
  const targetMajor = opts.targetMajor ?? 24;
  const fromMajor = opts.fromMajor ?? 18;
  const transformationCompleted = opts.transformationCompleted !== false;
  const executeScripts = opts.executeScripts === true;

  let pkgJson: Record<string, unknown> = {};
  const pkgPath = path.join(absDir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      pkgJson = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    } catch {
      pkgJson = {};
    }
  }

  const stages: PipelineStageOutcome[] = [];

  // 1. Syntax check across all source files
  const sourceFiles = await listSourceFiles(absDir);
  const syntaxErrors: string[] = [];
  for (const rel of sourceFiles) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const diags = syntaxDiagnostics(rel, read.text);
    if (diags.length > 0) syntaxErrors.push(`${rel}: TS${diags[0]}`);
  }
  const syntaxPassed = syntaxErrors.length === 0;
  stages.push({
    stage: 'syntax',
    status: syntaxPassed ? 'passed' : 'failed',
    detail: syntaxPassed ? `${sourceFiles.length} source file(s) parsed cleanly` : `${syntaxErrors.length} syntax error(s): ${syntaxErrors[0]}`,
  });

  // 2. TypeScript typecheck (when tsconfig.json exists and executeScripts=true) — fail-closed local tsc only, never npx
  let typeCheckPassed = true;
  if (existsSync(path.join(absDir, 'tsconfig.json')) && executeScripts) {
    const localTsc = path.join(absDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
    if (!existsSync(localTsc)) {
      typeCheckPassed = false;
      stages.push({
        stage: 'typecheck',
        status: 'failed',
        detail: `Local tsc not found at ${localTsc} (refusing npx network fallback)`,
      });
    } else {
      const spec = resolveSpawn(localTsc, ['--noEmit']);
      const tsc = spawnSync(spec.command, spec.args, {
        cwd: absDir,
        encoding: 'utf8',
        timeout: 60_000,
        shell: false,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
      });
      typeCheckPassed = tsc.status === 0;
      stages.push({
        stage: 'typecheck',
        status: typeCheckPassed ? 'passed' : 'failed',
        detail: typeCheckPassed ? 'tsc --noEmit passed' : `tsc --noEmit failed (exit ${tsc.status})`,
      });
    }
  } else {
    stages.push({
      stage: 'typecheck',
      status: 'skipped',
      detail: existsSync(path.join(absDir, 'tsconfig.json')) ? 'Skipped (executeScripts=false)' : 'No tsconfig.json',
    });
  }

  // 3. Dependency integrity
  let peerConflicts = 0;
  let dependencyIntegrityPassed = true;
  if (existsSync(pkgPath)) {
    const graph = buildDependencyGraph(absDir);
    peerConflicts = graph.peerConflicts.length;
    dependencyIntegrityPassed = peerConflicts === 0;
    stages.push({
      stage: 'dependencies',
      status: dependencyIntegrityPassed ? 'passed' : 'failed',
      detail: dependencyIntegrityPassed
        ? `Dependency graph clean (${Object.keys(graph.nodes).length} package(s))`
        : `${peerConflicts} peer conflict(s) detected`,
    });
  } else {
    stages.push({ stage: 'dependencies', status: 'skipped', detail: 'No package.json' });
  }

  // 4. Framework compatibility
  const fw = await detectFrameworksAndTooling(absDir, fromMajor, targetMajor);
  const fwIssues = fw.detected.filter((f) => f.status !== 'compatible').length;
  const frameworkCompatPassed = fwIssues === 0;
  stages.push({
    stage: 'framework',
    status: frameworkCompatPassed ? 'passed' : 'failed',
    detail: frameworkCompatPassed
      ? `${fw.detected.length} framework(s) compatible`
      : `${fwIssues} framework(s) require upgrade`,
  });

  // 5-7. Lint, Tests, Build (when executeScripts=true and script exists)
  const scriptStages: Array<{ key: ValidationStageKey; script: string }> = [
    { key: 'lint', script: 'lint' },
    { key: 'tests', script: 'test' },
    { key: 'build', script: 'build' },
  ];
  const scriptOk: Record<'lint' | 'tests' | 'build', boolean> = { lint: true, tests: true, build: true };
  for (const s of scriptStages) {
    if (!executeScripts || !hasScript(pkgJson, s.script)) {
      stages.push({
        stage: s.key,
        status: 'skipped',
        detail: !hasScript(pkgJson, s.script) ? `No "${s.script}" script` : 'Skipped (executeScripts=false)',
      });
    } else {
      const res = runNpmScript(absDir, s.script);
      scriptOk[s.key as 'lint' | 'tests' | 'build'] = res.ok;
      stages.push({ stage: s.key, status: res.ok ? 'passed' : 'failed', detail: res.detail });
    }
  }

  // 8. Runtime startup validation
  let runtimeValidationPassed = true;
  if (opts.runtimeEntry) {
    const rt = await verifyRuntimeExecution({ cwd: absDir, entryFile: opts.runtimeEntry });
    runtimeValidationPassed = rt.status === 'passed';
    stages.push({
      stage: 'runtime',
      status: runtimeValidationPassed ? 'passed' : 'failed',
      detail: runtimeValidationPassed ? 'Runtime startup probe passed' : `Runtime probe ${rt.status}: ${rt.failureCategory ?? 'unknown'}`,
    });
  } else {
    stages.push({ stage: 'runtime', status: 'skipped', detail: 'No runtimeEntry configured' });
  }

  let pluginHooksOk = true;
  for (const hook of opts.extensionHost?.getExtensions().validationHooks ?? []) {
    const out = hook.check(absDir);
    if (!out.ok) pluginHooksOk = false;
    stages.push({
      stage: 'runtime',
      status: out.ok ? 'passed' : 'failed',
      detail: `Plugin hook "${hook.id}": ${out.detail}`,
    });
  }

  const kafkaReport = await analyzeKafkaArchitecture(absDir);
  const apiAndInfraReport = await analyzeDatabaseCloudAndApis(absDir);
  const helmK8sReport = await analyzeHelmAndK8s(absDir, targetMajor);
  const inventoryDiff = opts.baselineInventory && opts.currentInventory
    ? compareInventoryBaselines(opts.baselineInventory, opts.currentInventory)
    : undefined;
  const missingRoutes: DiscoveredApiRoute[] = [];
  if (Array.isArray(opts.baselineRoutes) && opts.baselineRoutes.length > 0) {
    const currentSet = new Set(apiAndInfraReport.routes.map((r) => `${r.method} ${r.path}`));
    for (const prev of opts.baselineRoutes) {
      if (!currentSet.has(`${prev.method} ${prev.path}`)) missingRoutes.push(prev);
    }
  }
  const kafkaCritical = kafkaReport.findings.filter((f) => f.severity === 'must-fix').length;
  const helmIncompatible = helmK8sReport.findings.filter((f) => f.status === 'incompatible-pin');
  const helmNeedsReview = helmK8sReport.findings.filter((f) => f.status === 'needs-review');
  const criticalTotal = (syntaxPassed ? 0 : syntaxErrors.length) + (opts.criticalFindingsCount ?? 0) + kafkaCritical + helmIncompatible.length;

  const allChecksOk =
    transformationCompleted &&
    syntaxPassed &&
    typeCheckPassed &&
    dependencyIntegrityPassed &&
    scriptOk.lint &&
    scriptOk.tests &&
    scriptOk.build &&
    runtimeValidationPassed &&
    pluginHooksOk &&
    missingRoutes.length === 0 &&
    !inventoryDiff?.regressionDetected &&
    helmIncompatible.length === 0;

  const qualityGates = evaluateQualityGates(
    {
      criticalFindings: criticalTotal,
      peerConflicts,
      unapprovedBankingDomains: 0,
      validationPassed: allChecksOk,
    },
    opts.waivers ?? [],
  );

  const overallPassed = qualityGates.passed && allChecksOk;
  const lifecycleState = resolveMigrationLifecycleState({
    transformationCompleted,
    overallPassed,
    requiresManualIntervention: !frameworkCompatPassed,
  });

  const stageOf = (k: ValidationStageKey) => stages.find((s) => s.stage === k);
  const toEntStatus = (s: PipelineStageOutcome | undefined, manualCond = false): EnterpriseValidationStatus => {
    if (!s || s.status === 'skipped') return manualCond ? 'requires-manual-verification' : 'not-evaluated';
    if (s.status === 'failed') return 'failed';
    return manualCond ? 'warning' : 'passed';
  };
  const statusBreakdown: MigrationValidationPipelineReport['statusBreakdown'] = [
    { area: 'Runtime Compatibility', status: toEntStatus(stageOf('runtime')), evidence: stageOf('runtime')?.detail ?? 'not run' },
    { area: 'Dependency Health', status: toEntStatus(stageOf('dependencies')), evidence: stageOf('dependencies')?.detail ?? 'not run' },
    { area: 'Build Results', status: toEntStatus(stageOf('build')), evidence: stageOf('build')?.detail ?? 'not run' },
    { area: 'Test Results', status: toEntStatus(stageOf('tests')), evidence: stageOf('tests')?.detail ?? 'not run' },
    {
      area: 'API Comparison',
      status: missingRoutes.length > 0 ? 'failed' : (apiAndInfraReport.duplicateRoutes.length > 0 ? 'warning' : 'passed'),
      evidence: `${apiAndInfraReport.routes.length} routes, ${missingRoutes.length} missing, ${apiAndInfraReport.duplicateRoutes.length} duplicate`,
    },
    {
      area: 'Kafka Analysis',
      status: kafkaCritical > 0 ? 'failed' : (kafkaReport.findings.length > 0 ? 'requires-manual-verification' : 'passed'),
      evidence: `${kafkaReport.topics.length} topics, ${kafkaReport.findings.length} finding(s)`,
    },
    {
      area: 'Framework & Infra',
      status: helmIncompatible.length > 0 ? 'failed' : (!frameworkCompatPassed || helmNeedsReview.length > 0 ? 'requires-manual-verification' : 'passed'),
      evidence: `${stageOf('framework')?.detail ?? 'evaluated'}; Helm/K8s: ${helmK8sReport.filesScanned} file(s), ${helmIncompatible.length} incompatible, ${helmNeedsReview.length} review`,
    },
  ];
  const unresolvedBlockers = [
    ...stages.filter((s) => s.status === 'failed').map((s) => `${s.stage}: ${s.detail}`),
    ...(missingRoutes.length > 0 ? [`Missing API routes: ${missingRoutes.map((r) => `${r.method} ${r.path}`).join(', ')}`] : []),
    ...(inventoryDiff?.regressionDetected
      ? [`Inventory baseline regression: ${[...inventoryDiff.missingRoutes, ...inventoryDiff.missingConsumers, ...inventoryDiff.missingProducers, ...inventoryDiff.missingScheduledJobs, ...inventoryDiff.missingEntryPoints].join(', ')}`]
      : []),
    ...kafkaReport.findings.filter((f) => f.severity === 'must-fix').map((f) => `Kafka: ${f.title}`),
    ...helmIncompatible.map((h) => `Helm/K8s: ${h.message} (${h.file}:${h.line})`),
  ];
  const manualVerificationRequired = [
    ...(!frameworkCompatPassed ? [`Framework upgrade review needed (${fwIssues} item(s))`] : []),
    ...kafkaReport.findings.filter((f) => f.kind === 'requires-runtime-broker').map((f) => f.title),
    ...helmNeedsReview.map((h) => `Helm/K8s review: ${h.message} (${h.file}:${h.line})`),
  ];

  const toCheckOutcome = (s: PipelineStageOutcome | undefined): CheckOutcome => {
    if (!s || s.status === 'skipped') return 'not-run';
    return s.status === 'passed' ? 'passed' : 'failed';
  };
  const mandatoryKeys: ValidationStageKey[] = ['syntax', 'typecheck', 'dependencies', 'build', 'tests', 'runtime'];
  const mandatoryChecks: MandatoryCheckRecord[] = mandatoryKeys.map((k) => ({
    name: k,
    status: toCheckOutcome(stageOf(k)),
  }));
  const migrationStatus = evaluateMigrationStatus({
    criticalUnresolved: criticalTotal,
    nonCriticalOpen: manualVerificationRequired.length,
    mandatoryChecks,
    behaviorDiffRegression: Boolean(inventoryDiff?.regressionDetected || missingRoutes.length > 0),
  });

  return {
    schema: 1,
    dir: absDir,
    targetMajor,
    lifecycleState,
    transformationCompleted,
    syntaxPassed,
    typeCheckPassed,
    dependencyIntegrityPassed,
    frameworkCompatPassed,
    lintPassed: scriptOk.lint,
    testsPassed: scriptOk.tests,
    buildPassed: scriptOk.build,
    runtimeValidationPassed,
    overallPassed: qualityGates.passed && allChecksOk,
    stages,
    qualityGates,
    statusBreakdown,
    unresolvedBlockers,
    manualVerificationRequired,
    kafkaReport,
    apiAndInfraReport,
    helmK8sReport,
    ...(inventoryDiff ? { inventoryDiff } : {}),
    migrationStatus,
    ...(missingRoutes.length > 0 ? { missingRoutes } : {}),
  };
}
