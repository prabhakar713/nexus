import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateIntelligentFix } from '../src/ai/fix-generator.js';
import { createAiProvider } from '../src/ai/provider.js';
import { evaluateAiCorpus } from '../src/ai/eval-corpus.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 4 AI Output Repair & Eval Harness', () => {
  it('extracts JSON wrapped in markdown fences without rejecting valid AI output', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-fence-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'app.js'), 'function f(n) { return new Buffer(n); }\nmodule.exports = { f };\n');

    const provider = createAiProvider({
      kind: 'openai',
      transport: async () => ({
        text: '```json\n{"candidateCode":"function f(n) { return Buffer.alloc(n); }\\nmodule.exports = { f };\\n","explanation":"Replaced with Buffer.alloc","confidence":"high","touchesSecurity":false,"references":[]}\n```',
        tokensUsed: 50,
        estimatedCostUsd: 0.001,
        model: 'test-model',
      }),
    });

    const res = await generateIntelligentFix(dir, { file: 'app.js', line: 1, topic: 'new Buffer(n)' }, provider);
    expect(res.kind).toBe('ai-proposed');
    expect(res.validated).toBe(true);
    expect(res.requiresApproval).toBe(true);
    expect(res.candidateText).toContain('Buffer.alloc(n)');
  });

  it('performs at most 1 bounded repair retry when first output fails schema or transformation validation', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-retry-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'app.js'), 'function f(n) { return new Buffer(n); }\nmodule.exports = { f };\n');

    let calls = 0;
    const provider = createAiProvider({
      kind: 'openai',
      transport: async (req) => {
        calls++;
        if (calls === 1) {
          return { text: 'not valid json', tokensUsed: 10, estimatedCostUsd: 0.001, model: 'test-model' };
        }
        expect(req.userPrompt).toContain('Previous candidate was rejected:');
        return {
          text: JSON.stringify({
            candidateCode: 'function f(n) { return Buffer.from(n); }\nmodule.exports = { f };\n',
            explanation: 'Fixed on bounded retry',
            confidence: 'medium',
            touchesSecurity: false,
            references: [],
          }),
          tokensUsed: 25,
          estimatedCostUsd: 0.001,
          model: 'test-model',
        };
      },
    });

    const res = await generateIntelligentFix(dir, { file: 'app.js', line: 1, topic: 'new Buffer(n)' }, provider);
    expect(calls).toBe(2);
    expect(res.kind).toBe('ai-proposed');
    expect(res.tokensUsed).toBe(35);

    // Fails closed after 2nd invalid attempt
    let badCalls = 0;
    const badProvider = createAiProvider({
      kind: 'openai',
      transport: async () => {
        badCalls++;
        return { text: '{broken', tokensUsed: 5, estimatedCostUsd: 0.001, model: 'test-model' };
      },
    });
    const failed = await generateIntelligentFix(dir, { file: 'app.js', line: 1, topic: 'new Buffer(n)' }, badProvider);
    expect(badCalls).toBe(2);
    expect(failed.kind).toBe('manual-required');
    expect(failed.validated).toBe(false);
  });

  it('evaluateAiCorpus computes deterministic accept and validator-rejection rates across 12 cases', async () => {
    const detReport = await evaluateAiCorpus();
    expect(detReport.total).toBe(12);
    expect(detReport.deterministicResolved).toBe(4);
    expect(detReport.aiAccepted).toBe(0);
    expect(detReport.acceptRate).toBeCloseTo(4 / 12, 4);
    expect(detReport.byTier['safe-baseline'].resolved).toBe(4);
    expect(detReport.byTier['adversarial-negative'].resolved).toBe(0);
  });
});
