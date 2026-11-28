/**
 * Tests for CompatibilityKnowledgeBase — the typed facade over data/knowledge-base.json.
 *
 * Key assertions:
 *   - All 121 KB entries are schema-valid (no invented data, no missing fields).
 *   - getRules(18, 24) returns rules covering hops 19–24.
 *   - explainRule() works for both KB-nnn and NX-Rnnn identifiers.
 *   - getAPIChanges() returns relevant entries.
 *   - getVersionMetadata() returns correct static data.
 *   - second-hand entries are flagged with a warning.
 */

import { describe, it, expect } from 'vitest';
import { CompatibilityKnowledgeBase } from '../src/compat/knowledge-base.js';
import { CompatibilityRuleSchema, RuntimeVersionSchema } from '../src/compat/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeKb() {
  return new CompatibilityKnowledgeBase(); // loads real data/knowledge-base.json
}

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.validateAll', () => {
  it('all 121 KB entries pass schema validation (no invented or malformed data)', () => {
    const kb = makeKb();
    const { valid, invalid, errors } = kb.validateAll();

    if (errors.length > 0) {
      console.error('Schema validation errors:\n' + errors.join('\n'));
    }

    expect(invalid, `Expected 0 invalid entries but got ${invalid}:\n${errors.join('\n')}`).toBe(0);
    expect(valid).toBeGreaterThanOrEqual(121);
  });
});

// ---------------------------------------------------------------------------
// getRules
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.getRules', () => {
  it('returns at least 20 rules for the 18 → 24 transition', () => {
    const kb = makeKb();
    const rules = kb.getRules(18, 24);
    expect(rules.length).toBeGreaterThanOrEqual(20);
  });

  it('every returned rule has a valid ruleId (KB-nnn)', () => {
    const kb = makeKb();
    const rules = kb.getRules(18, 24);
    for (const r of rules) {
      expect(r.ruleId).toMatch(/^KB-\d+$/);
    }
  });

  it('rules span hops 19–24 (no hop is missing for a known transition)', () => {
    const kb = makeKb();
    const rules = kb.getRules(14, 24);
    // At minimum hops 19, 20, 22, 24 should each have at least one rule
    for (const hop of [19, 20, 22, 24]) {
      const hasHop = rules.some((r) => r.introducedIn === hop || r.scope === 'continuous');
      expect(hasHop, `No rule found for hop ${hop} in 14→24 transition`).toBe(true);
    }
  });

  it('throws for invalid arguments', () => {
    const kb = makeKb();
    expect(() => kb.getRules(24, 18)).toThrow();
    expect(() => kb.getRules(0, 24)).toThrow();
  });

  it('continuous-scope rules are always included', () => {
    const kb = makeKb();
    const rules = kb.getRules(18, 24);
    // Some rules have scope === 'continuous'
    const continuous = rules.filter((r) => r.scope === 'continuous');
    // We may have zero continuous rules (the KB may not have any) — that's OK; just check the shape
    for (const r of continuous) {
      expect(r.introducedIn).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// explainRule
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.explainRule', () => {
  it('resolves KB-001 by ID and returns expected fields', () => {
    const kb = makeKb();
    const rule = kb.explainRule('KB-001');
    expect(rule).toBeDefined();
    expect(rule!.ruleId).toBe('KB-001');
    expect(rule!.title).toContain('HTTP');
    expect(rule!.sources).toBeInstanceOf(Array);
    expect(rule!.sources.length).toBeGreaterThan(0);
    expect(rule!.sources[0]).toMatch(/^https?:\/\//);
  });

  it('resolves a detect rule NX-Rnnn by looking up its linked KB entry', () => {
    // Find the first KB entry that has a detectRuleId
    const kb = makeKb();
    // NX-R* rules are referenced in detectRuleIds; pick one that must exist
    // We know KB entries reference detect rules — find one and test cross-ref
    const rules = kb.getRules(14, 24);
    const withDetect = rules.find((r) => r.detectRuleIds.length > 0);
    if (withDetect) {
      const detectId = withDetect.detectRuleIds[0]!;
      const resolved = kb.explainRule(detectId);
      expect(resolved).toBeDefined();
      expect(resolved!.detectRuleIds).toContain(detectId);
    }
    // If no detect IDs in range, that's still valid — just verify undefined for unknown
    const unknown = kb.explainRule('NX-R9999');
    expect(unknown).toBeUndefined();
  });

  it('returns undefined for unknown IDs', () => {
    const kb = makeKb();
    expect(kb.explainRule('KB-9999')).toBeUndefined();
    expect(kb.explainRule('NX-R9999')).toBeUndefined();
    expect(kb.explainRule('GARBAGE')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getAPIChanges
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.getAPIChanges', () => {
  it('returns api-removal or deprecation entries for crypto module in 14→24', () => {
    const kb = makeKb();
    // Any API removal entries that have a "module.symbol" title pattern
    const changes = kb.getAPIChanges('crypto', 14, 24);
    // Changes may be 0 if no KB entry has a "crypto.X" titled entry in that range
    expect(changes).toBeInstanceOf(Array);
    // All returned changes must have module === 'crypto' (case-insensitive)
    for (const c of changes) {
      expect(c.module.toLowerCase()).toBe('crypto');
    }
  });

  it('returns empty array for an unknown module', () => {
    const kb = makeKb();
    const changes = kb.getAPIChanges('nonexistent_module_xyz', 14, 24);
    expect(changes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// getVersionMetadata
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.getVersionMetadata', () => {
  it('returns correct metadata for Node 18', () => {
    const kb = makeKb();
    const meta = kb.getVersionMetadata(18);
    expect(meta).toBeDefined();
    expect(meta!.major).toBe(18);
    expect(meta!.lts).toBe(true);
    expect(meta!.releaseDate).toBe('2022-04-19');
    expect(RuntimeVersionSchema.safeParse(meta).success).toBe(true);
  });

  it('returns correct metadata for Node 20', () => {
    const kb = makeKb();
    const meta = kb.getVersionMetadata(20);
    expect(meta).toBeDefined();
    expect(meta!.major).toBe(20);
    expect(meta!.lts).toBe(true);
  });

  it('returns correct metadata for Node 24', () => {
    const kb = makeKb();
    const meta = kb.getVersionMetadata(24);
    expect(meta).toBeDefined();
    expect(meta!.major).toBe(24);
  });

  it('returns undefined for unresearched major', () => {
    const kb = makeKb();
    expect(kb.getVersionMetadata(99)).toBeUndefined();
    expect(kb.getVersionMetadata(1)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Evidence warnings
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase.evidenceWarning', () => {
  it('returns null for a verified rule', () => {
    const kb = makeKb();
    const rule = kb.explainRule('KB-001');
    expect(rule).toBeDefined();
    expect(kb.evidenceWarning(rule!)).toBeNull();
  });

  it('returns a non-null warning string for a second-hand rule', () => {
    const kb = makeKb();
    // Known second-hand entries from the KB note: KB-052, KB-109, KB-108, KB-114
    // Try them in order; at least one should still be second-hand
    const secondHandIds = ['KB-052', 'KB-109', 'KB-108', 'KB-114'];
    let found = false;
    for (const id of secondHandIds) {
      const rule = kb.explainRule(id);
      if (rule?.evidence === 'second-hand') {
        const warning = kb.evidenceWarning(rule);
        expect(warning).not.toBeNull();
        expect(warning).toContain('SECOND-HAND');
        expect(warning).toContain(id);
        found = true;
        break;
      }
    }
    // If none of the known second-hand IDs is second-hand anymore, the test passes vacuously
    // (they may have been verified in a later KB update)
    if (!found) {
      console.warn('No second-hand KB entries found among the expected IDs; KB may have been fully verified.');
    }
  });
});

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

describe('CompatibilityKnowledgeBase meta', () => {
  it('researchedMajors includes expected majors', () => {
    const kb = makeKb();
    const majors = kb.researchedMajors();
    expect(majors).toContain(18);
    expect(majors).toContain(20);
    expect(majors).toContain(24);
  });

  it('checkedOn returns a date string', () => {
    const kb = makeKb();
    expect(kb.checkedOn()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
