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

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isClean, isGitRepo } from '../core/git.js';
import { isInsideReal } from '../core/inside.js';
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
  const write = isGitRepo(absDir) && isClean(absDir);
  await orchestrateMigration(absDir, plan.requiredRecipes, { write, force: false });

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
    const detailText = failedStages[0]?.detail ?? rawErr;
    const fileMatch = detailText.match(/([A-Za-z0-9_./-]+\.(?:ts|tsx|js|jsx|mjs|cjs))/);
    const candidateFile = fileMatch?.[1]?.trim();
    const isCodeFile = Boolean(candidateFile);
    if (analysis.category === 'parsing-failure' || analysis.category === 'runtime-regression') {
      if (candidateFile && isCodeFile) {
        const targetAbs = path.resolve(absDir, candidateFile);
        if (!isInsideReal(absDir, targetAbs)) {
          escalationReasons.push(`Refused path outside project root: ${candidateFile}`);
          continue;
        }
        const fix = await generateIntelligentFix(
          absDir,
          { file: candidateFile, topic: rawErr, fromMajor, toMajor },
          provider,
        );
        if (fix.validated && fix.candidateText && !fix.securitySensitive && (!fix.requiresApproval || opts.approveAiFixes)) {
          writeAtomic(targetAbs, Buffer.from(fix.candidateText, 'utf8'));
          actionTaken = `Applied validated fix (${fix.kind}) to ${candidateFile}`;
        }
      }
    } else if (candidateFile && isCodeFile) {
      const fullPath = path.resolve(absDir, candidateFile);
      if (isInsideReal(absDir, fullPath) && existsSync(fullPath)) {
        const fileText = readFileSync(fullPath, 'utf8');
        const repair = attemptSafeRepair(candidateFile, fileText, 'duplicate-semicolon');
        if (repair.repaired && repair.text) {
          writeAtomic(fullPath, Buffer.from(repair.text, 'utf8'));
          actionTaken = repair.explanation;
        }
      }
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
