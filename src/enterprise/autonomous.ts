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

import { existsSync, readFileSync } from 'node:fs';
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
} from './transaction.js';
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
  status: 'succeeded' | 'failed' | 'rolled-back' | 'awaiting-authorization';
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
        transformationCompleted: true,
        executeScripts: false,
      });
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
        status: val.overallPassed ? 'succeeded' : 'failed',
      });
      return {
        schema: 1,
        migrationId: decision.migrationId,
        dir: decision.dir,
        status: val.overallPassed ? 'succeeded' : 'failed',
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

    try {
      for (const rel of tx.baselineHashes.keys()) {
        const abs = path.join(decision.dir, rel);
        if (existsSync(abs)) beforeContents.set(rel, readFileSync(abs));
      }
      // Optimistic concurrency check before writing
      const concurrent = verifyOptimisticConcurrency(tx);
      if (concurrent.length > 0) {
        throw new Error(`Optimistic concurrency conflict: ${concurrent.join(', ')}`);
      }

      const maxRetries = Math.max(0, auth.maxRetries ?? 1);
      let orch: OrchestrationReport | null = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        orch = await orchestrateMigration(decision.dir, decision.plan.requiredRecipes, {
          write: true,
          force: auth.force === true,
          verifyIdempotency: true,
        });
        if (orch.finalReport && orch.finalReport.errors.length === 0) break;
      }
      addCheckpoint(tx, 'codemods-applied', `${orch?.finalReport?.changed.length ?? 0} file(s)`);

      const changedSnapshots: Array<{ rel: string; before: Buffer; after: Buffer }> = [];
      for (const ch of orch?.finalReport?.changed ?? []) {
        const abs = path.join(decision.dir, ch.file);
        const before = beforeContents.get(ch.file);
        if (before && existsSync(abs)) {
          changedSnapshots.push({ rel: ch.file, before, after: readFileSync(abs) });
        }
      }

      manifestPath = createRollbackManifest(tx.migrationId, tx.projectDir, changedSnapshots, tx.stateDir).manifestPath;
      if (!orch?.finalReport || orch.finalReport.errors.length > 0) {
        throw new Error('Migration transformations failed');
      }

      if (auth.authorizeInstall && decision.plan.dependencyUpgrades.length > 0) {
        const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const spec = resolveSpawn(npmBin, ['install', '--ignore-scripts']);
        const inst = spawnSync(spec.command, spec.args, {
          cwd: decision.dir,
          encoding: 'utf8',
          timeout: 60_000,
          shell: false,
          windowsVerbatimArguments: spec.windowsVerbatimArguments,
        });
        if (inst.status !== 0) {
          throw new Error(`Dependency install failed (exit ${inst.status})`);
        }
      }

      const val = await runValidationPipeline(decision.dir, {
        fromMajor: decision.plan.fromMajor,
        targetMajor: decision.plan.toMajor,
        transformationCompleted: Boolean(orch?.finalReport && orch.finalReport.errors.length === 0),
        executeScripts: auth.executeValidationScripts === true,
      });

      if (!val.overallPassed) throw new Error('Migration validation failed');
      commitTransaction(tx, changedSnapshots);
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
      let ab: ReturnType<typeof abortAndRollbackTransaction> = { rollback: null };
      try {
        ab = abortAndRollbackTransaction(tx, msg, manifestPath);
      } catch (rollbackError) {
        failures.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      const rollbackComplete = Boolean(ab.rollback && !ab.rollback.errors.length && !ab.rollback.skippedDeveloperModified.length);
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
        validationResults: null,
        failures,
        recoveryOperations: recoveryOps,
        status: rollbackComplete ? 'rolled-back' : 'failed',
      });
      return {
        schema: 1,
        migrationId: decision.migrationId,
        dir: decision.dir,
        status: rollbackComplete ? 'rolled-back' : 'failed',
        orchestration: null,
        validation: null,
        auditRecord: rec,
        rolledBack: rollbackComplete,
        error: msg,
      };
    }
  }
}
