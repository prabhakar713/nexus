/**
 * Intelligence Evaluation Benchmark Suite (Phase 11).
 *
 * Compares deterministic migration, AI-assisted migration, and expected manual
 * transformations over fixed reproducible fixtures — measuring detection/fix
 * accuracy, false positives/negatives, tokens, execution time, and cost.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { generateIntelligentFix } from './fix-generator.js';
import { createAiProvider, type AiProvider } from './provider.js';

export interface IntelligenceBenchmarkCase {
  id: string;
  file: string;
  inputCode: string;
  expectedCode: string;
  expectedIssueDetected: boolean;
  preferredRecipeIds: string[];
  topic: string;
}

export interface IntelligenceModeMetrics {
  mode: 'deterministic' | 'ai-assisted';
  totalCases: number;
  detectedCount: number;
  exactFixMatches: number;
  falsePositives: number;
  falseNegatives: number;
  detectionAccuracy: number;
  fixAccuracy: number;
  transformationSuccessRate: number;
  totalTokens: number;
  elapsedMs: number;
  estimatedCostUsd: number;
}

export interface IntelligenceBenchmarkReport {
  schema: 1;
  deterministic: IntelligenceModeMetrics;
  aiAssisted: IntelligenceModeMetrics;
}

async function evalMode(
  mode: 'deterministic' | 'ai-assisted',
  cases: IntelligenceBenchmarkCase[],
  provider: AiProvider,
): Promise<IntelligenceModeMetrics> {
  const t0 = performance.now();
  let detectedCount = 0;
  let exactFixMatches = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let validTransforms = 0;
  let totalTokens = 0;

  const dir = mkdtempSync(path.join(tmpdir(), `nx-ai-bench-${mode}-`));
  try {
    writeFileSync(path.join(dir, 'package.json'), '{"name":"bench","version":"1.0.0"}', 'utf8');
    for (const c of cases) {
      const abs = path.join(dir, c.file);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, c.inputCode, 'utf8');

      const res = await generateIntelligentFix(
        dir,
        { file: c.file, topic: c.topic, preferredRecipeIds: c.preferredRecipeIds },
        provider,
      );
      totalTokens += res.tokensUsed;
      const producedFix = res.kind !== 'manual-required' && Boolean(res.candidateText);
      if (producedFix) detectedCount++;
      if (res.validated) validTransforms++;

      if (c.expectedIssueDetected && !producedFix) falseNegatives++;
      if (!c.expectedIssueDetected && producedFix) falsePositives++;
      const actualOut = res.candidateText ?? c.inputCode;
      if (actualOut === c.expectedCode) exactFixMatches++;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const total = Math.max(1, cases.length);
  const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
  return {
    mode,
    totalCases: cases.length,
    detectedCount,
    exactFixMatches,
    falsePositives,
    falseNegatives,
    detectionAccuracy: Math.round(((cases.length - falsePositives - falseNegatives) / total) * 1000) / 1000,
    fixAccuracy: Math.round((exactFixMatches / total) * 1000) / 1000,
    transformationSuccessRate: Math.round((validTransforms / total) * 1000) / 1000,
    totalTokens,
    elapsedMs,
    estimatedCostUsd: Math.round((totalTokens / 1000) * 0.002 * 10000) / 10000,
  };
}

export async function runIntelligenceBenchmark(
  cases: IntelligenceBenchmarkCase[],
  aiProvider: AiProvider = createAiProvider({ kind: 'none' }),
): Promise<IntelligenceBenchmarkReport> {
  const detProvider = createAiProvider({ kind: 'none' });
  const deterministic = await evalMode('deterministic', cases, detProvider);
  const aiAssisted = await evalMode('ai-assisted', cases, aiProvider);
  return {
    schema: 1,
    deterministic,
    aiAssisted,
  };
}
