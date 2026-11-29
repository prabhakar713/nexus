/**
 * Controlled Validation & Self-Correction Loop (Phase 7).
 *
 * Implements:
 *   Analyze -> Plan -> Propose Fix -> Review -> Apply -> Test -> Analyze Failure -> Retry or Escalate
 *
 * Enforces `maxRetries` to prevent infinite loops, uses `classifyFailure()` for
 * structured diagnostics, applies only approved & validated corrections, and
 * never hides failed validations.
 */

import path from 'node:path';
import { writeAtomic } from '../core/safe-write.js';
import { buildMigrationExecutionPlan } from '../intelligence/migration-planner.js';
import { orchestrateMigration } from '../core/orchestrator.js';
import { runValidationPipeline, type MigrationValidationPipelineReport } from '../healing/validation-pipeline.js';
import { classifyFailure, type FailureAnalysis } from '../healing/failure-classifier.js';
import { attemptSafeRepair } from '../healing/auto-repair.js';
import { generateIntelligentFix } from './fix-generator.js';
import { createAiProvider, type AiProvider } from './provider.js';

export interface CorrectionAttempt {
  attempt: number;
  stage: string;
  validationPassed: boolean;
  failureAnalysis?: FailureAnalysis;
  actionTaken: string;
}

export interface SelfCorrectionLoopResult {
  schema: 1;
  dir: string;
  status: 'passed' | 'repaired' | 'escalated';
  attempts: CorrectionAttempt[];
  finalValidation: MigrationValidationPipelineReport;
  escalationReasons: string[];
}

export async function runSelfCorrectionLoop(
  dir: string,
  opts: {
    fromMajor?: number;
    toMajor?: number;
    maxRetries?: number;
    approveAiFixes?: boolean;
    executeScripts?: boolean;
    provider?: AiProvider;
    /** Optional test hook to inject a repairable failure on early attempts. */
    simulateFailureOnAttempt?: (attempt: number) => string | null;
  } = {},
): Promise<SelfCorrectionLoopResult> {
  const absDir = path.resolve(dir);
  const fromMajor = opts.fromMajor ?? 18;
  const toMajor = opts.toMajor ?? 24;
  const maxRetries = Math.max(0, opts.maxRetries ?? 2);
  const provider = opts.provider ?? createAiProvider({ kind: 'none' });

  const plan = await buildMigrationExecutionPlan(absDir, { fromMajor, toMajor });
  await orchestrateMigration(absDir, plan.requiredRecipes, { write: true, force: true });

  const attempts: CorrectionAttempt[] = [];
  const escalationReasons: string[] = [];
  let finalValidation = await runValidationPipeline(absDir, {
    fromMajor,
    targetMajor: toMajor,
    transformationCompleted: true,
    executeScripts: opts.executeScripts === true,
  });

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const simulatedErr = opts.simulateFailureOnAttempt?.(attempt) ?? null;
    const failedStages = finalValidation.stages.filter((s) => s.status === 'failed');
    const isOk = finalValidation.overallPassed && !simulatedErr;

    if (isOk) {
      attempts.push({
        attempt,
        stage: 'validate',
        validationPassed: true,
        actionTaken: attempt === 1 ? 'Passed on initial validation' : 'Passed after corrective repair',
      });
      return {
        schema: 1,
        dir: absDir,
        status: attempt === 1 ? 'passed' : 'repaired',
        attempts,
        finalValidation,
        escalationReasons,
      };
    }

    const rawErr = simulatedErr ?? failedStages.map((s) => `${s.stage}: ${s.detail}`).join('; ');
    const analysis = classifyFailure(rawErr);

    if (attempt > maxRetries) {
      escalationReasons.push(`Max retries (${maxRetries}) reached: ${analysis.rootCause}`);
      attempts.push({
        attempt,
        stage: failedStages[0]?.stage ?? 'validate',
        validationPassed: false,
        failureAnalysis: analysis,
        actionTaken: 'Escalated to human operator (retry limit reached)',
      });
      break;
    }

    // Attempt bounded deterministic repair or approved AI proposal
    let actionTaken = `Analyzed ${analysis.category}: ${analysis.recommendedFix}`;
    if (analysis.category === 'parsing-failure' || analysis.category === 'runtime-regression') {
      const targetFile = failedStages[0]?.detail.split(':')[0];
      if (targetFile && targetFile.endsWith('.ts')) {
        const fix = await generateIntelligentFix(
          absDir,
          { file: targetFile, topic: rawErr, fromMajor, toMajor },
          provider,
        );
        if (fix.validated && fix.candidateText && (!fix.requiresApproval || opts.approveAiFixes)) {
          writeAtomic(path.join(absDir, targetFile), Buffer.from(fix.candidateText, 'utf8'));
          actionTaken = `Applied validated fix (${fix.kind}) to ${targetFile}`;
        }
      }
    } else {
      // Try duplicate-semicolon safe deterministic cleanup if applicable
      const dummyCheck = attemptSafeRepair('check.ts', rawErr, 'duplicate-semicolon');
      if (dummyCheck.repaired) actionTaken = dummyCheck.explanation;
    }

    attempts.push({
      attempt,
      stage: failedStages[0]?.stage ?? 'validate',
      validationPassed: false,
      failureAnalysis: analysis,
      actionTaken,
    });

    finalValidation = await runValidationPipeline(absDir, {
      fromMajor,
      targetMajor: toMajor,
      transformationCompleted: true,
      executeScripts: opts.executeScripts === true,
    });
  }

  return {
    schema: 1,
    dir: absDir,
    status: 'escalated',
    attempts,
    finalValidation,
    escalationReasons,
  };
}
