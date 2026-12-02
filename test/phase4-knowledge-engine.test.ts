import { describe, it, expect } from 'vitest';
import { getCompatibilityKnowledgeEngine } from '../src/compat/knowledge-engine.js';
import { createDefaultCompatibilityGraph } from '../src/intelligence/compat-graph.js';
import { resolveVersionTransition } from '../src/intelligence/version-model.js';

describe('Phase 4 Stage 1: Version-Aware Compatibility Knowledge Engine', () => {
  it('supports Node 14, 16, 18, 20, 22 -> 24 and flags intermediate testing hops for Node 14 & 16', () => {
    const engine = getCompatibilityKnowledgeEngine();

    const r14 = engine.query({ fromMajor: 14, toMajor: 24 });
    const r16 = engine.query({ fromMajor: 16, toMajor: 24 });
    const r18 = engine.query({ fromMajor: 18, toMajor: 24 });
    const r20 = engine.query({ fromMajor: 20, toMajor: 24 });
    const r22 = engine.query({ fromMajor: 22, toMajor: 24 });

    expect(r14.summary.intermediateNodeRequired).toBe(true);
    expect(r16.summary.intermediateNodeRequired).toBe(true);
    expect(r18.summary.intermediateNodeRequired).toBe(false);
    expect(r20.summary.intermediateNodeRequired).toBe(false);
    expect(r22.summary.intermediateNodeRequired).toBe(false);

    expect(r14.rules.length).toBeGreaterThan(r18.rules.length);
    expect(r18.rules.length).toBeGreaterThan(r22.rules.length);
    expect(r14.summary.fullyAutomatic + r14.summary.automaticWithApproval).toBeGreaterThan(0);

    for (const rule of r16.rules.slice(0, 10)) {
      expect(rule.officialEvidence.length).toBeGreaterThan(0);
      expect(rule.validationStrategy.length).toBeGreaterThan(0);
      expect(rule.sourceMajors.length).toBeGreaterThan(0);
    }
  });

  it('supports odd source majors (15, 17, 19, 21, 23) in resolveVersionTransition', () => {
    for (const odd of [15, 17, 19, 21, 23]) {
      const t = resolveVersionTransition(odd, 24);
      expect(t.supported).toBe(true);
      expect(t.sourceMajor).toBe(odd);
      expect(t.targetMajor).toBe(24);
    }
  });

  it('aligns default compatibility graph relations with runtime-deprecated Node 24 APIs', () => {
    const g = createDefaultCompatibilityGraph();
    const utilIsArray = g.queryByTarget('builtin-api', 'util.isArray', 18, 24);
    const slowBuffer = g.queryByTarget('builtin-api', 'SlowBuffer', 16, 24);
    const fsFok = g.queryByTarget('builtin-api', 'fs.F_OK', 18, 24);

    expect(utilIsArray[0]?.relation).toBe('deprecates');
    expect(slowBuffer[0]?.relation).toBe('deprecates');
    expect(fsFok[0]?.relation).toBe('deprecates');
  });
});
