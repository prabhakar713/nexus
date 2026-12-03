import { describe, it, expect } from 'vitest';
import { renderDetectPretty, renderRunPretty } from '../src/core/pretty.js';
import type { DetectReport } from '../src/detect/index.js';
import type { RunReport } from '../src/core/runner.js';

describe('pretty formatters', () => {
  it('renders DetectReport grouped into Application Code, Config & Infra, and Tests', () => {
    const report: DetectReport = {
      dir: '/tmp/sample-service',
      filesScanned: 3,
      configFilesScanned: 1,
      findings: [
        { file: 'src/app.js', line: 12, ruleId: 'NX-R016', severity: 'must-fix', message: 'util.isString removed in Node 23', confidence: 'SAFE' },
        { file: 'Dockerfile', line: 1, ruleId: 'NX-R047', severity: 'requires-testing', message: 'Alpine uses musl', confidence: 'SAFE' },
        { file: 'test/app.test.js', line: 8, ruleId: 'NX-R058', severity: 'recommended', message: 'process.version check', confidence: 'REVIEW' },
      ],
      errors: [],
      skipped: [],
      countsBySeverity: { 'must-fix': 1, 'requires-testing': 1, verify: 0, recommended: 1 },
      unproven: [],
      coverage: { resolved: 2, total: 3, ratio: 0.6667, byConfidence: { SAFE: 2, REVIEW: 1, UNPROVEN: 0 }, files: { total: 3, analysed: 3, skipped: 0, errored: 0 } },
      verdict: 'FINDINGS',
      complete: false,
      files: [],
      duplicatesCollapsed: 0,
      stats: { filesDiscovered: 3, parseFailures: 0 },
    };
    const out = renderDetectPretty(report);
    expect(out).toContain('=== Application Code (1 files) ===');
    expect(out).toContain('=== Config & Infra (1 files) ===');
    expect(out).toContain('=== Tests (1 files) ===');
    expect(out).toContain('L12   [must-fix] NX-R016 (SAFE)');
    expect(out).toContain('--format sarif');
  });

  it('renders RunReport with per-file SAFE edits and REVIEW/UNPROVEN sites', () => {
    const report: RunReport = {
      dir: '/tmp/sample-service',
      recipes: ['nexus.util-is-typeof'],
      mode: 'dry-run',
      filesScanned: 2,
      changed: [{ file: 'src/guards.js', edits: 2 }],
      errors: [],
      skipped: [],
      totalEdits: 2,
      sites: [
        { file: 'src/guards.js', recipe: 'nexus.util-is-typeof', startLine: 4, endLine: 4, confidence: 'SAFE', reason: 'namespace-binding', action: 'edit' },
        { file: 'src/guards.js', recipe: 'nexus.util-is-types', startLine: 9, endLine: 9, confidence: 'REVIEW', reason: 'computed-property', action: 'left-unchanged' },
      ],
      confidenceCounts: { SAFE: 1, REVIEW: 1, UNPROVEN: 0 },
      files: [],
    };
    const out = renderRunPretty(report);
    expect(out).toContain('NEXUS Run (dry-run)');
    expect(out).toContain('src/guards.js — 1 rewritten, 1 REVIEW');
    expect(out).toContain('✓ L4    SAFE     nexus.util-is-typeof (namespace-binding) -> edit');
    expect(out).toContain('! L9    REVIEW   nexus.util-is-types (computed-property) -> left-unchanged');
    expect(out).toContain('--write --branch');
  });
});
