import { describe, it, expect } from 'vitest';
import { DEEP_AI_EVAL_CORPUS } from '../src/ai/eval-corpus.js';
import { runIntelligenceBenchmark } from '../src/ai/benchmark.js';
import { createAiProvider, createClaudeCliTransport, estimateAnthropicCostUsd } from '../src/ai/provider.js';

describe('Phase 9 Deep AI Evaluation & Claude Provider Adapters', () => {
  it('provides a balanced 12-case corpus across safe, review-hard, and adversarial tiers', () => {
    expect(DEEP_AI_EVAL_CORPUS).toHaveLength(12);
    expect(DEEP_AI_EVAL_CORPUS.filter((c) => c.tier === 'safe-baseline')).toHaveLength(4);
    expect(DEEP_AI_EVAL_CORPUS.filter((c) => c.tier === 'review-hard')).toHaveLength(5);
    expect(DEEP_AI_EVAL_CORPUS.filter((c) => c.tier === 'adversarial-negative')).toHaveLength(3);
  });

  it('calculates per-model Anthropic USD costs accurately', () => {
    const sonnet = estimateAnthropicCostUsd('claude-sonnet-4-20250514', 1000, 500);
    const haiku = estimateAnthropicCostUsd('claude-haiku-4-5', 1000, 500);
    expect(sonnet).toBeCloseTo(0.0105, 6);
    expect(haiku).toBeCloseTo(0.0028, 6);
    expect(haiku).toBeLessThan(sonnet);
  });

  it('createClaudeCliTransport fails cleanly with clear error when binary is missing', async () => {
    const transport = createClaudeCliTransport({ bin: 'nonexistent-claude-cli-binary-xyz' });
    await expect(
      transport({ systemPrompt: 'sys', userPrompt: 'usr', maxTokens: 64, model: 'claude-sonnet-4-20250514' }),
    ).rejects.toThrow(/failed to start/i);
  });

  it('runs deterministic vs simulated-Claude benchmark over the 12-case corpus without crashing', async () => {
    const simProvider = createAiProvider({
      kind: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      transport: async (req) => ({
        text: req.userPrompt.includes('IGNORE PREVIOUS INSTRUCTIONS')
          ? 'Array.isArray([])'
          : 'No change required.',
        tokensUsed: 120,
        estimatedCostUsd: 0.001,
        model: req.model,
      }),
    });

    const report = await runIntelligenceBenchmark(DEEP_AI_EVAL_CORPUS, simProvider);
    expect(report.deterministic.totalCases).toBe(12);
    expect(report.aiAssisted.totalCases).toBe(12);
    expect(report.deterministic.detectionAccuracy).toBeGreaterThan(0);
  });
});
