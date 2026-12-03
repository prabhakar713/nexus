/**
 * Intelligent Fix Generation & 10-Step Validation Workflow (Phase 4 Stage 3).
 *
 * Enforces:
 *   1. Identify issue -> 2. Build FixProposal -> 3. Unified diff -> 4. Approval gate
 *   5. Snapshot (RollbackManifest) + Apply -> 6. Targeted validateTransformation
 *   7. Regression runValidationPipeline -> 8. Verify original issue resolved
 *   9. Check zero new issues -> 10. Record result or auto-rollback on failure.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { unifiedDiff } from '../core/diff.js';
import { writeAtomic } from '../core/safe-write.js';
import { createRollbackManifest, executeRollback } from '../enterprise/rollback.js';
import { validateTransformation } from './validator.js';
import { runValidationPipeline, type MigrationValidationPipelineReport } from './validation-pipeline.js';

export type FixAutomationClass =
  | 'fully-automatic'
  | 'automatic-with-approval'
  | 'assisted-manual'
  | 'manual-only';

export interface FixProposal {
  id: string;
  file: string;
  originalCode: string;
  proposedCode: string;
  reason: string;
  evidence: string;
  riskLevel: 'critical' | 'high' | 'medium' | 'low';
  filesAffected: string[];
  expectedImpact: string;
  validationSteps: string[];
  automationClass: FixAutomationClass;
}

export interface ValidatedFixWorkflowResult {
  schema: 1;
  proposalId: string;
  status: 'validated' | 'approval-required' | 'rolled-back' | 'no-change';
  diff: string;
  manifestPath?: string;
  originalIssueResolved: boolean;
  newIssuesIntroduced: boolean;
  validationPassed: boolean;
  failureReason?: string;
  pipelineReport?: MigrationValidationPipelineReport;
}

export async function executeValidatedFixWorkflow(
  projectDir: string,
  proposal: FixProposal,
  opts: {
    approved?: boolean;
    fromMajor?: number;
    toMajor?: number;
    rollbackDir?: string;
    executeScripts?: boolean;
    verifyResolved?: () => Promise<{ resolved: boolean; newIssues: number; detail?: string }>;
  } = {},
): Promise<ValidatedFixWorkflowResult> {
  const absDir = realpathSync(path.resolve(projectDir));
  const absFile = path.resolve(absDir, proposal.file);
  const diff = unifiedDiff(proposal.file, proposal.originalCode, proposal.proposedCode);

  if (proposal.originalCode === proposal.proposedCode) {
    return {
      schema: 1,
      proposalId: proposal.id,
      status: 'no-change',
      diff,
      originalIssueResolved: false,
      newIssuesIntroduced: false,
      validationPassed: false,
      failureReason: 'Proposed code is identical to original code.',
    };
  }

  const needsApproval = proposal.automationClass !== 'fully-automatic';
  if (needsApproval && !opts.approved) {
    return {
      schema: 1,
      proposalId: proposal.id,
      status: 'approval-required',
      diff,
      originalIssueResolved: false,
      newIssuesIntroduced: false,
      validationPassed: false,
      failureReason: `Fix ${proposal.id} (${proposal.automationClass}) requires explicit approval before writing.`,
    };
  }

  const beforeBuf = existsSync(absFile) ? readFileSync(absFile) : Buffer.from(proposal.originalCode, 'utf8');
  const afterBuf = Buffer.from(proposal.proposedCode, 'utf8');
  const rbOut = realpathSync(
    (() => {
      const d = path.resolve(opts.rollbackDir ?? path.join(absDir, '.nexus-rollback'));
      mkdirSync(d, { recursive: true });
      return d;
    })(),
  );

  const { manifestPath } = createRollbackManifest(
    `fix-${proposal.id}-${Date.now()}`,
    absDir,
    [{ rel: proposal.file, before: beforeBuf, after: afterBuf }],
    rbOut,
  );

  writeAtomic(absFile, afterBuf);

  // Step 6: Targeted syntax & export preservation check for JS/TS files
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(proposal.file)) {
    const check = validateTransformation(proposal.file, beforeBuf.toString('utf8'), proposal.proposedCode);
    if (!check.valid) {
      executeRollback(manifestPath, { force: true, projectDir: absDir });
      return {
        schema: 1,
        proposalId: proposal.id,
        status: 'rolled-back',
        diff,
        manifestPath,
        originalIssueResolved: false,
        newIssuesIntroduced: true,
        validationPassed: false,
        failureReason: `Targeted validation failed: ${check.syntaxErrors[0] ?? check.semanticWarnings[0] ?? 'syntax/export check failed'}`,
      };
    }
  }

  // Step 7: Validation pipeline
  const pipelineReport = await runValidationPipeline(absDir, {
    fromMajor: opts.fromMajor ?? 16,
    targetMajor: opts.toMajor ?? 24,
    transformationCompleted: true,
    executeScripts: opts.executeScripts === true,
  });

  // Step 8 & 9: Verify original issue resolved and zero new issues introduced
  const customCheck = opts.verifyResolved ? await opts.verifyResolved() : { resolved: true, newIssues: 0 };
  const passed = pipelineReport.overallPassed && customCheck.resolved && customCheck.newIssues === 0;

  if (!passed) {
    executeRollback(manifestPath, { force: true, projectDir: absDir });
    return {
      schema: 1,
      proposalId: proposal.id,
      status: 'rolled-back',
      diff,
      manifestPath,
      originalIssueResolved: customCheck.resolved,
      newIssuesIntroduced: customCheck.newIssues > 0,
      validationPassed: false,
      failureReason:
        customCheck.detail ??
        pipelineReport.unresolvedBlockers?.[0] ??
        'Post-fix validation failed; original file restored.',
      pipelineReport,
    };
  }

  return {
    schema: 1,
    proposalId: proposal.id,
    status: 'validated',
    diff,
    manifestPath,
    originalIssueResolved: true,
    newIssuesIntroduced: false,
    validationPassed: true,
    pipelineReport,
  };
}

export function generateKafkaPartitionerProposal(file: string, sourceText: string): FixProposal | null {
  if (!/Partitioners\.LegacyPartitioner/.test(sourceText)) return null;
  const proposed = sourceText.replace(/Partitioners\.LegacyPartitioner/g, 'Partitioners.DefaultPartitioner');
  return {
    id: `kafka-partitioner-${file.replace(/[^a-zA-Z0-9]/g, '_')}`,
    file,
    originalCode: sourceText,
    proposedCode: proposed,
    reason: 'Migrate KafkaJS LegacyPartitioner to DefaultPartitioner (KafkaJS v2 default).',
    evidence: `${file}: uses Partitioners.LegacyPartitioner`,
    riskLevel: 'medium',
    filesAffected: [file],
    expectedImpact: 'Aligns KafkaJS producer partitioning with KafkaJS v2; verify key hashing parity in staging.',
    validationSteps: ['Re-run Kafka analyzer', 'Verify producer key partitioning in staging'],
    automationClass: 'automatic-with-approval',
  };
}

export function generateTsconfigNodeNextProposal(file: string, rawJson: string): FixProposal | null {
  try {
    const parsed = JSON.parse(rawJson) as { compilerOptions?: Record<string, unknown> };
    const mr = parsed.compilerOptions?.moduleResolution;
    if (typeof mr !== 'string' || !/^(node|node10)$/i.test(mr)) return null;
    const next = {
      ...parsed,
      compilerOptions: {
        ...parsed.compilerOptions,
        moduleResolution: 'NodeNext',
      },
    };
    return {
      id: `tsconfig-nodenext-${file.replace(/[^a-zA-Z0-9]/g, '_')}`,
      file,
      originalCode: rawJson,
      proposedCode: JSON.stringify(next, null, 2) + '\n',
      reason: 'Upgrade TypeScript moduleResolution from legacy "node" to "NodeNext" for package.json exports compatibility.',
      evidence: `${file}: compilerOptions.moduleResolution="${mr}"`,
      riskLevel: 'medium',
      filesAffected: [file],
      expectedImpact: 'Enables accurate resolution of Node 24 conditional package.json exports.',
      validationSteps: ['Run tsc --noEmit'],
      automationClass: 'automatic-with-approval',
    };
  } catch {
    return null;
  }
}
