/**
 * Multi-Agent Migration Architecture (Phase 6).
 *
 * Coordinates 8 specialized, non-mutating agents through a central coordinator:
 *   1. ProjectAnalysisAgent
 *   2. NodeCompatAgent
 *   3. DependencyAgent
 *   4. FrameworkAgent
 *   5. CodeTransformAgent
 *   6. SecurityReviewAgent
 *   7. TestValidationAgent
 *   8. MigrationReportingAgent
 *
 * Agents NEVER independently overwrite source files; they return typed
 * structured outputs to the central orchestrator.
 */

import path from 'node:path';
import { understandProject, type ProjectUnderstandingGraph } from './project-understanding.js';
import { analyzeSemanticCompatibility, type SemanticAnalysisReport } from '../compat/semantic.js';
import { analyzeDependencyIntelligence, type DependencyIntelligenceReport } from '../deps/intelligence.js';
import { auditBankingSecurity, type BankingSecurityAuditReport } from '../enterprise/banking-security.js';
import { generateMigrationPreview, type MigrationPreviewReport } from '../core/preview.js';
import { runValidationPipeline, type MigrationValidationPipelineReport } from '../healing/validation-pipeline.js';
import { createAiProvider, type AiProvider } from './provider.js';

export type AgentName =
  | 'ProjectAnalysisAgent'
  | 'NodeCompatAgent'
  | 'DependencyAgent'
  | 'FrameworkAgent'
  | 'CodeTransformAgent'
  | 'SecurityReviewAgent'
  | 'TestValidationAgent'
  | 'MigrationReportingAgent';

export interface AgentResult<T = unknown> {
  agent: AgentName;
  ok: boolean;
  canWriteFiles: false;
  durationMs: number;
  output: T;
}

export interface MultiAgentWorkflowReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  providerKind: string;
  agentsExecuted: AgentName[];
  understanding: ProjectUnderstandingGraph;
  compatibility: SemanticAnalysisReport;
  dependencies: DependencyIntelligenceReport;
  frameworks: ProjectUnderstandingGraph['frameworks'];
  transformPreview: MigrationPreviewReport;
  securityReview: BankingSecurityAuditReport;
  validation: MigrationValidationPipelineReport;
  summaryReport: {
    totalRoutes: number;
    totalMiddleware: number;
    safeAutoFixes: number;
    manualFixes: number;
    securityFindings: number;
    validationPassed: boolean;
  };
  aiSummary?: string;
}

export class MultiAgentCoordinator {
  constructor(private readonly provider: AiProvider = createAiProvider({ kind: 'none' })) {}

  async run(
    dir: string,
    opts: { fromMajor?: number; toMajor?: number; executeScripts?: boolean } = {},
  ): Promise<MultiAgentWorkflowReport> {
    const absDir = path.resolve(dir);
    const fromMajor = opts.fromMajor ?? 18;
    const toMajor = opts.toMajor ?? 24;
    const agentsExecuted: AgentName[] = [];

    // 1. ProjectAnalysisAgent
    const understanding = await understandProject(absDir);
    agentsExecuted.push('ProjectAnalysisAgent');

    // 2. NodeCompatAgent
    const compatibility = await analyzeSemanticCompatibility(absDir, fromMajor, toMajor);
    agentsExecuted.push('NodeCompatAgent');

    // 3. DependencyAgent
    const dependencies = await analyzeDependencyIntelligence(absDir, fromMajor, toMajor);
    agentsExecuted.push('DependencyAgent');

    // 4. FrameworkAgent
    const frameworks = understanding.frameworks;
    agentsExecuted.push('FrameworkAgent');

    // 5. CodeTransformAgent (dry-run preview only — never writes directly)
    const transformPreview = await generateMigrationPreview(absDir, { fromMajor, toMajor });
    agentsExecuted.push('CodeTransformAgent');

    // 6. SecurityReviewAgent
    const securityReview = await auditBankingSecurity(absDir);
    agentsExecuted.push('SecurityReviewAgent');

    // 7. TestValidationAgent
    const validation = await runValidationPipeline(absDir, {
      fromMajor,
      targetMajor: toMajor,
      transformationCompleted: true,
      executeScripts: opts.executeScripts === true,
    });
    agentsExecuted.push('TestValidationAgent');

    // 8. MigrationReportingAgent
    const summaryReport = {
      totalRoutes: understanding.routes.length,
      totalMiddleware: understanding.middleware.length,
      safeAutoFixes: compatibility.counts['safe-auto'],
      manualFixes: compatibility.counts.manual + compatibility.counts.unsupported,
      securityFindings: securityReview.criticalCount + securityReview.highCount,
      validationPassed: validation.overallPassed,
    };
    let aiSummary: string | undefined;
    if (this.provider.available) {
      try {
        const res = await this.provider.complete(
          'Summarize the Node.js migration readiness report concisely using only the provided counts.',
          JSON.stringify({ fromMajor, toMajor, frameworks: frameworks.detected.map((f) => f.displayName), summaryReport }),
        );
        if (res?.text) aiSummary = res.text;
      } catch {
        // Never fail deterministic diagnostics if optional AI provider fails
      }
    }
    agentsExecuted.push('MigrationReportingAgent');

    return {
      schema: 1,
      dir: absDir,
      fromMajor,
      toMajor,
      providerKind: this.provider.kind,
      agentsExecuted,
      understanding,
      compatibility,
      dependencies,
      frameworks,
      transformPreview,
      securityReview,
      validation,
      summaryReport,
      ...(aiSummary ? { aiSummary } : {}),
    };
  }
}
