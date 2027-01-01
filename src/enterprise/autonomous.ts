/**
 * Autonomous Migration Orchestrator (Phase 3).
 *
 * Strictly separates:
 *   1. `prepareDecision()` (read-only inspection, planning, banking/security audit, risk classification)
 *   2. `execute()` (requires explicit authorization for HIGH/CRITICAL/banking/install actions,
 *      uses MigrationTransaction + optimistic concurrency + orchestrateMigration + validation pipeline
 *      + retry/rollback + MigrationAuditLogger).
 *
 * Never lets AI recommendations directly mutate files.
 */

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { buildMigrationExecutionPlan, type MigrationExecutionPlan } from '../intelligence/migration-planner.js';
import { auditBankingSecurity, type BankingSecurityAuditReport } from './banking-security.js';
import { classifyEnterpriseChangeRisk, type EnterpriseRiskClassification } from './risk-gates.js';
import { orchestrateMigration, type OrchestrationReport } from '../core/orchestrator.js';
import { resolveSpawn } from '../core/spawn.js';
import { runValidationPipeline, type MigrationValidationPipelineReport } from '../healing/validation-pipeline.js';
import {
  abortAndRollbackTransaction,
  addCheckpoint,
  beginTransaction,
  commitTransaction,
  verifyOptimisticConcurrency,
  persistTransactionProgress,
} from './transaction.js';
import { listMatching } from '../core/files.js';
import { isInsideReal } from '../core/inside.js';
import { resolveRecipes } from '../recipes/all.js';
import { createRollbackManifest } from './rollback.js';
import { MigrationAuditLogger, type MigrationAuditRecord } from './observability.js';
import type { UpgradeStrategy } from '../deps/planner.js';

export interface AutonomousPlanOptions {
  fromMajor?: number;
  toMajor?: number;
  strategy?: UpgradeStrategy;
  bankingProfile?: boolean;
  includeConfig?: boolean;
}

export interface AutonomousDecision {
  schema: 1;
  migrationId: string;
  dir: string;
  plan: MigrationExecutionPlan;
  securityAudit: BankingSecurityAuditReport;
  riskClassification: EnterpriseRiskClassification;
  authorizationRequired: {
    riskyMigration: boolean;
    bankingIntegrations: boolean;
    dependencyInstall: boolean;
    reasons: string[];
  };
  manualRecommendations: string[];
}

export interface ExecutionAuthorization {
  authorizeRisky?: boolean;
  authorizeBanking?: boolean;
  authorizeInstall?: boolean;
  dryRun?: boolean;
  force?: boolean;
  maxRetries?: number;
  executeValidationScripts?: boolean;
  auditLogPath?: string;
}

export interface AutonomousExecutionResult {
  schema: 1;
  migrationId: string;
  dir: string;
  status: 'previewed' | 'succeeded' | 'failed' | 'rolled-back' | 'awaiting-authorization';
  orchestration: OrchestrationReport | null;
  validation: MigrationValidationPipelineReport | null;
  auditRecord: MigrationAuditRecord;
  rolledBack: boolean;
  error?: string;
}

export class AutonomousMigrationOrchestrator {
  async prepareDecision(dir: string, opts: AutonomousPlanOptions = {}): Promise<AutonomousDecision> {
    const absDir = path.resolve(dir);
    const migrationId = `mig-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    const [plan, securityAudit] = await Promise.all([
      buildMigrationExecutionPlan(absDir, opts),
      auditBankingSecurity(absDir),
    ]);

    const riskClassification = classifyEnterpriseChangeRisk({
      fromMajor: plan.fromMajor,
      toMajor: plan.toMajor,
      affectedFiles: [],
      affectedDependencies: plan.dependencyUpgrades.map((d) => d.name),
      securityFindings: securityAudit.criticalCount,
      breakingChangesCount: plan.potentialBreakingChanges.length,
      bankingDomainsCount: securityAudit.bankingProfile.domainsDetected.length,
      nativeModulesCount: plan.dependencyIntelligence.plan.nativeModules.requiresRebuildCount,
      hasManualInterventions: plan.manualInterventions.length > 0,
    });

    const reasons: string[] = [];
    const riskyMigration = riskClassification.manualApprovalRequired;
    const bankingIntegrations = securityAudit.requiresSecurityReview || securityAudit.bankingProfile.hits.length > 0;
    const dependencyInstall = plan.dependencyUpgrades.length > 0;

    if (riskyMigration) reasons.push(`Risk tier is ${riskClassification.tier} (manual approval required).`);
    if (bankingIntegrations) reasons.push(`Banking/security review required (${securityAudit.bankingProfile.domainsDetected.join(', ') || 'security findings'}).`);
    if (dependencyInstall) reasons.push(`${plan.dependencyUpgrades.length} dependency upgrade(s) require explicit install authorization.`);

    return {
      schema: 1,
      migrationId,
      dir: absDir,
      plan,
      securityAudit,
      riskClassification,
      authorizationRequired: {
        riskyMigration,
        bankingIntegrations,
        dependencyInstall,
        reasons,
      },
      manualRecommendations: plan.manualInterventions,
    };
  }

  async execute(
    decision: AutonomousDecision,
    auth: ExecutionAuthorization = {},
  ): Promise<AutonomousExecutionResult> {
    const t0 = performance.now();
    const logger = new MigrationAuditLogger(auth.auditLogPath);
    const dryRun = auth.dryRun !== false;
    const projectId = path.basename(decision.dir);

    // Enforce authorization gates for non-dry-run execution
    if (!dryRun) {
      if (decision.authorizationRequired.riskyMigration && !auth.authorizeRisky) {
        const rec = logger.record({
          schema: 1,
          migrationId: decision.migrationId,
          projectId,
          serviceId: projectId,
          sourceVersion: decision.plan.fromMajor,
          targetVersion: decision.plan.toMajor,
          timestamp: new Date().toISOString(),
          durationMs: Math.round(performance.now() - t0),
          recipesExecuted: [],
          fileChanges: [],
          dependencyChanges: [],
          validationResults: null,
          failures: ['Authorization required for HIGH/CRITICAL migration (set authorizeRisky: true).'],
          recoveryOperations: [],
          status: 'awaiting-authorization',
        });
        return {
          schema: 1,
          migrationId: decision.migrationId,
          dir: decision.dir,
          status: 'awaiting-authorization',
          orchestration: null,
          validation: null,
          auditRecord: rec,
          rolledBack: false,
          error: 'Authorization required for HIGH/CRITICAL migration.',
        };
      }
      if (decision.authorizationRequired.bankingIntegrations && !auth.authorizeBanking) {
        const rec = logger.record({
          schema: 1,
          migrationId: decision.migrationId,
          projectId,
          serviceId: projectId,
          sourceVersion: decision.plan.fromMajor,
          targetVersion: decision.plan.toMajor,
          timestamp: new Date().toISOString(),
          durationMs: Math.round(performance.now() - t0),
          recipesExecuted: [],
          fileChanges: [],
          dependencyChanges: [],
          validationResults: null,
          failures: ['Authorization required for banking-sensitive integration migration (set authorizeBanking: true).'],
          recoveryOperations: [],
          status: 'awaiting-authorization',
        });
        return {
          schema: 1,
          migrationId: decision.migrationId,
          dir: decision.dir,
          status: 'awaiting-authorization',
          orchestration: null,
          validation: null,
          auditRecord: rec,
          rolledBack: false,
          error: 'Authorization required for banking-sensitive migration.',
        };
      }
    }

    if (dryRun) {
      const orch = await orchestrateMigration(decision.dir, decision.plan.requiredRecipes, {
        write: false,
        verifyIdempotency: false,
      });
      const val = await runValidationPipeline(decision.dir, {
        fromMajor: decision.plan.fromMajor,
        targetMajor: decision.plan.toMajor,
        transformationCompleted: false,
        executeScripts: false,
      });
      const previewStatus = orch.finalReport && orch.finalReport.errors.length === 0 ? 'previewed' : 'failed';
      const rec = logger.record({
        schema: 1,
        migrationId: decision.migrationId,
        projectId,
        serviceId: projectId,
        sourceVersion: decision.plan.fromMajor,
        targetVersion: decision.plan.toMajor,
        timestamp: new Date().toISOString(),
        durationMs: Math.round(performance.now() - t0),
        recipesExecuted: orch.orderedRecipes,
        fileChanges: orch.finalReport?.changed ?? [],
        dependencyChanges: decision.plan.dependencyUpgrades.map((d) => ({ name: d.name, action: 'upgrade', target: d.to })),
        validationResults: { overallPassed: val.overallPassed, stages: val.stages.map((s) => ({ stage: s.stage, status: s.status })) },
        failures: orch.finalReport?.errors.map((e) => `${e.file}: ${e.message}`) ?? [],
        recoveryOperations: [],
        status: previewStatus,
      });
      return {
        schema: 1,
        migrationId: decision.migrationId,
        dir: decision.dir,
        status: previewStatus,
        orchestration: orch,
        validation: val,
        auditRecord: rec,
        rolledBack: false,
      };
    }

    // Real write execution inside a MigrationTransaction
    const tx = await beginTransaction(decision.dir, decision.migrationId);
    const beforeContents = new Map<string, Buffer>();

    let manifestPath: string | undefined;
    const recoveryOps: string[] = [];
    const failures: string[] = [];
    let snapshotCoverageComplete = true;
    let mutationStarted = false;
    const plannedSnapshots = new Map<string, { rel: string; before: Buffer; after: Buffer; intermediate?: Buffer[] }>();
    let committed = false;
    let orchestration: OrchestrationReport | null = null;
    let validation: MigrationValidationPipelineReport | null = null;

    try {
      for (const rel of tx.baselineHashes.keys()) {
        const abs = path.join(decision.dir, rel);
        if (existsSync(abs)) beforeContents.set(rel, readFileSync(abs));
      }
      const configPatterns = resolveRecipes(decision.plan.requiredRecipes).config.flatMap(recipe => recipe.files);
      const configFiles = await listMatching(decision.dir, [
        ...configPatterns, '**/package.json', '**/package-lock.json', '**/npm-shrinkwrap.json',
      ], ['**/node_modules/**', '**/.git/**', '**/.nexus-enterprise/**']);
      for (const rel of configFiles) {
        const abs = path.join(decision.dir, rel);
        if (isInsideReal(decision.dir, abs) && lstatSync(abs).isFile()) {
          beforeContents.set(rel, readFileSync(abs));
        }
      }
      // Optimistic concurrency check before writing
      const concurrent = verifyOptimisticConcurrency(tx);
      if (concurrent.length > 0) {
        throw new Error(`Optimistic concurrency conflict: ${concurrent.join(', ')}`);
      }

      // Do not retry a partially applied multi-wave migration without rollback.
      mutationStarted = true;
      const orch = orchestration = await orchestrateMigration(decision.dir, decision.plan.requiredRecipes, {
        write: true,
        force: auth.force === true,
        verifyIdempotency: true,
        beforeBatchWrite: changes => {
          const next = new Map(plannedSnapshots);
          for (const change of changes) {
            const previous = next.get(change.rel);
            const original = previous?.before ?? beforeContents.get(change.rel);
            if (!original || !(previous?.after ?? original).equals(change.before)) {
              throw new Error(`Untracked or externally modified migration file: ${change.rel}`);
            }
            next.set(change.rel, { rel: change.rel, before: original, after: change.after,
              intermediate: previous ? [...(previous.intermediate ?? []), previous.after] : [],
            });
          }
          // Use a fresh generation so an interrupted manifest write cannot corrupt earlier snapshots.
          const generation = `${tx.migrationId}-wave-${tx.checkpoints.length}`;
          const persisted = createRollbackManifest(generation, tx.projectDir, [...next.values()], tx.stateDir).manifestPath;
          addCheckpoint(tx, 'batch-snapshot-persisted', `${next.size} tracked file(s)`);
          persistTransactionProgress(tx, persisted);
          manifestPath = persisted;
          for (const [rel, snapshot] of next) plannedSnapshots.set(rel, snapshot);
        },
      });
      const reports = orch.waveReports ?? (orch.finalReport ? [orch.finalReport] : []);
      const changedFiles = new Set(reports.flatMap(report => report.changed.map(change => change.file)));
      const changedSnapshots: Array<{ rel: string; before: Buffer; after: Buffer }> = [];
      const missingSnapshots: string[] = [];
      for (const rel of changedFiles) {
        const abs = path.join(decision.dir, rel);
        const before = beforeContents.get(rel);
        if (before && existsSync(abs) && isInsideReal(decision.dir, abs) && lstatSync(abs).isFile()) {
          changedSnapshots.push({ rel, before, after: readFileSync(abs) });
        } else {
          missingSnapshots.push(rel);
        }
      }
      addCheckpoint(tx, 'codemods-applied', `${changedFiles.size} file(s) across all waves`);
      manifestPath = createRollbackManifest(tx.migrationId, tx.projectDir, changedSnapshots, tx.stateDir).manifestPath;
      persistTransactionProgress(tx, manifestPath);
      snapshotCoverageComplete = missingSnapshots.length === 0;
      if (missingSnapshots.length) throw new Error(`Missing rollback snapshots: ${missingSnapshots.join(', ')}`);
      if (!orch.finalReport || reports.some(report => report.errors.length > 0) || !orch.idempotent) {
        throw new Error('Migration transformations or idempotency verification failed');
      }

      if (auth.authorizeInstall && decision.plan.dependencyUpgrades.length > 0) {
        const rootPackage = JSON.parse(readFileSync(path.join(decision.dir, 'package.json'), 'utf8')) as { packageManager?: string };
        if ((rootPackage.packageManager && !rootPackage.packageManager.startsWith('npm@')) ||
            ['yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].some(file => existsSync(path.join(decision.dir, file)))) {
          throw new Error('Automatic dependency installation currently supports npm projects only');
        }
        // Avoid creating a new lockfile that the current rollback schema cannot remove.
        if (!['package-lock.json', 'npm-shrinkwrap.json'].some(file => beforeContents.has(file))) {
          throw new Error('Automatic npm installation requires an existing root lockfile for rollback');
        }
        const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const spec = resolveSpawn(npmBin, ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
        const inst = spawnSync(spec.command, spec.args, {
          cwd: decision.dir,
          encoding: 'utf8',
          timeout: 60_000,
          shell: false,
          windowsVerbatimArguments: spec.windowsVerbatimArguments,
        });
        // Refresh the manifest even when npm exits unsuccessfully after writing a lockfile.
        for (const [rel, before] of beforeContents) {
          if (!/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|package\.json)$/.test(rel)) continue;
          const abs = path.join(decision.dir, rel);
          if (!existsSync(abs) || !isInsideReal(decision.dir, abs) || !lstatSync(abs).isFile()) {
            snapshotCoverageComplete = false;
            continue;
          }
          const after = readFileSync(abs);
          const existing = changedSnapshots.findIndex(change => change.rel === rel);
          if (existing >= 0) changedSnapshots[existing] = { rel, before, after };
          else if (!before.equals(after)) changedSnapshots.push({ rel, before, after });
        }
        manifestPath = createRollbackManifest(tx.migrationId, tx.projectDir, changedSnapshots, tx.stateDir).manifestPath;
      persistTransactionProgress(tx, manifestPath);
        if (!snapshotCoverageComplete) throw new Error('Dependency rollback coverage incomplete');
        if (inst.error || inst.status !== 0) {
          throw new Error(`Dependency lockfile update failed: ${inst.error?.message ?? inst.status}`);
        }
        addCheckpoint(tx, 'dependency-lockfile-updated', 'Lockfile only; installed dependencies unchanged');
      }

      const val = validation = await runValidationPipeline(decision.dir, {
        fromMajor: decision.plan.fromMajor,
        targetMajor: decision.plan.toMajor,
        transformationCompleted: Boolean(orch?.finalReport && orch.finalReport.errors.length === 0),
        executeScripts: auth.executeValidationScripts === true,
      });

      if (!val.overallPassed) throw new Error('Migration validation failed');
      commitTransaction(tx, changedSnapshots);
      committed = true;
      const status = val.overallPassed ? 'succeeded' : 'failed';
      const rec = logger.record({
        schema: 1,
        migrationId: decision.migrationId,
        projectId,
        serviceId: projectId,
        sourceVersion: decision.plan.fromMajor,
        targetVersion: decision.plan.toMajor,
        timestamp: new Date().toISOString(),
        durationMs: Math.round(performance.now() - t0),
        recipesExecuted: orch?.orderedRecipes ?? [],
        fileChanges: orch?.finalReport?.changed ?? [],
        dependencyChanges: decision.plan.dependencyUpgrades.map((d) => ({ name: d.name, action: 'upgrade', target: d.to })),
        validationResults: { overallPassed: val.overallPassed, stages: val.stages.map((s) => ({ stage: s.stage, status: s.status })) },
        failures: val.overallPassed ? [] : val.stages.filter((s) => s.status === 'failed').map((s) => s.detail),
        recoveryOperations: recoveryOps,
        status,
      });

      return {
        schema: 1,
        migrationId: decision.migrationId,
        dir: decision.dir,
        status,
        orchestration: orch,
        validation: val,
        auditRecord: rec,
        rolledBack: false,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(msg);
      // Audit failures after commit must never trigger rollback without the lock.
      if (committed) throw e;
      let ab: ReturnType<typeof abortAndRollbackTransaction> = { rollback: null };
      try {
        ab = abortAndRollbackTransaction(tx, msg, manifestPath, mutationStarted && (!manifestPath || !snapshotCoverageComplete));
      } catch (rollbackError) {
        failures.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      const rollbackComplete = Boolean(snapshotCoverageComplete && ab.rollback && !ab.rollback.errors.length && !ab.rollback.skippedDeveloperModified.length);
      if (ab.rollback) {
        recoveryOps.push(`Rolled back ${ab.rollback.restored.length} file(s)`);
      }
      const rec = logger.record({
        schema: 1,
        migrationId: decision.migrationId,
        projectId,
        serviceId: projectId,
        sourceVersion: decision.plan.fromMajor,
        targetVersion: decision.plan.toMajor,
        timestamp: new Date().toISOString(),
        durationMs: Math.round(performance.now() - t0),
        recipesExecuted: decision.plan.requiredRecipes,
        fileChanges: [],
        dependencyChanges: [],
        validationResults: validation ? { overallPassed: validation.overallPassed, stages: validation.stages.map(s => ({ stage: s.stage, status: s.status })) } : null,
        failures,
        recoveryOperations: recoveryOps,
        status: rollbackComplete ? 'rolled-back' : 'failed',
      });
      return {
        schema: 1,
        migrationId: decision.migrationId,
        dir: decision.dir,
        status: rollbackComplete ? 'rolled-back' : 'failed',
        orchestration,
        validation,
        auditRecord: rec,
        rolledBack: rollbackComplete,
        error: msg,
      };
    }
  }
}
