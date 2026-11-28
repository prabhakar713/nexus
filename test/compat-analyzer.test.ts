/**
 * Tests for the Compatibility Analyzer — analyzeCompatibility() orchestrates
 * detectInDir + planMigration + selectRecipesForTransition → CompatAnalysisResult.
 *
 * Runs against the fixtures/sample-service or pilot/payments-service-node14.
 */

import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { analyzeCompatibility } from '../src/compat/analyzer.js';
import { CompatAnalysisResultSchema } from '../src/compat/types.js';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

/** Creates a minimal Node.js service in a temp directory for testing. */
function makeFixture(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-compat-analyzer-'));

  // package.json
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'compat-analyzer-fixture',
      version: '1.0.0',
      engines: { node: '>=18' },
    }, null, 2),
    'utf8',
  );

  // A JS file with a deprecated API (createCipher is flagged by NX-R*) 
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(
    path.join(dir, 'src', 'crypto-usage.js'),
    `const crypto = require('crypto');\n// legacy cipher — to be migrated\nconst c = crypto.createCipher('aes-128-cbc', 'secret');\n`,
    'utf8',
  );

  // A tsconfig so ts-morph can parse
  writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'commonjs' } }),
    'utf8',
  );

  return dir;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('analyzeCompatibility', () => {
  it('returns a schema-valid CompatAnalysisResult for a minimal fixture', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24, { kbOnly: false });

    const parsed = CompatAnalysisResultSchema.safeParse(result);
    if (!parsed.success) {
      console.error('Schema errors:', parsed.error.issues);
    }
    expect(parsed.success, 'Result must conform to CompatAnalysisResultSchema').toBe(true);
  }, 30_000);

  it('result has schema === 1 and correct fromMajor/toMajor', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24);

    expect(result.schema).toBe(1);
    expect(result.fromMajor).toBe(18);
    expect(result.toMajor).toBe(24);
    expect(result.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  }, 30_000);

  it('summary counts are non-negative and self-consistent', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24);

    const { summary, findings } = result;
    expect(summary.critical).toBeGreaterThanOrEqual(0);
    expect(summary.high).toBeGreaterThanOrEqual(0);
    expect(summary.medium).toBeGreaterThanOrEqual(0);
    expect(summary.low).toBeGreaterThanOrEqual(0);
    expect(summary.informational).toBeGreaterThanOrEqual(0);
    expect(summary.autoFixable).toBeGreaterThanOrEqual(0);
    expect(summary.manualOnly).toBeGreaterThanOrEqual(0);

    const totalRiskCounts = summary.critical + summary.high + summary.medium + summary.low + summary.informational;
    expect(totalRiskCounts).toBe(findings.length);
    expect(summary.autoFixable + summary.manualOnly).toBe(findings.length);
  }, 30_000);

  it('kb-only mode skips AST detection and still returns KB rules', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24, { kbOnly: true });

    expect(result.schema).toBe(1);
    expect(result.rules.length).toBeGreaterThan(0);
    // In kb-only mode, filePath findings come from KB-only rules (project-level)
    // All AST-sourced findings (with filePath pointing to src/) should be absent
    const astFindings = result.findings.filter((f) => f.filePath !== null && f.filePath.includes('src/'));
    expect(astFindings).toHaveLength(0);
  }, 30_000);

  it('recipes list is non-empty for 18→24 transition', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24, { kbOnly: true });
    expect(result.recipes.length).toBeGreaterThan(0);
  }, 30_000);

  it('all MigrationRecommendation findings have required fields', async () => {
    const dir = makeFixture();
    const result = await analyzeCompatibility(dir, 18, 24);

    for (const f of result.findings) {
      expect(f.id).toMatch(/^REC-\d{3,}$/);
      expect(f.ruleId).toBeTruthy();
      expect(f.title).toBeTruthy();
      expect(['Critical', 'High', 'Medium', 'Low', 'Informational']).toContain(f.riskLevel);
      expect(['must-fix', 'requires-testing', 'verify', 'recommended']).toContain(f.severity);
      expect(typeof f.autoFix).toBe('boolean');
      expect(f.action).toBeTruthy();
      expect(f.source).toMatch(/^https?:\/\//);
    }
  }, 30_000);

  it('fromMajor must be less than toMajor', async () => {
    const dir = makeFixture();
    await expect(analyzeCompatibility(dir, 24, 18)).rejects.toThrow();
  }, 10_000);

  it('marks auto-fixable findings when NX-R* maps to a selected nexus.* recipe', async () => {
    const dir = makeFixture();
    writeFileSync(
      path.join(dir, 'src', 'util-usage.js'),
      `const util = require('util');\nmodule.exports = (x) => util.isArray(x);\n`,
      'utf8',
    );
    const result = await analyzeCompatibility(dir, 18, 24);
    expect(result.summary.autoFixable).toBeGreaterThan(0);
    const utilFinding = result.findings.find((f) => f.ruleId === 'NX-R009');
    expect(utilFinding?.autoFix).toBe(true);
  }, 30_000);

  it('surfaces incompatible engines and native addon hints from package-lock.json', async () => {
    const dir = makeFixture();
    writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'compat-analyzer-fixture',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'compat-analyzer-fixture', version: '1.0.0' },
          'node_modules/old-pkg': {
            version: '1.2.3',
            engines: { node: '<18' },
          },
          'node_modules/bcrypt': {
            version: '5.0.0',
          },
        },
      }, null, 2),
      'utf8',
    );
    const result = await analyzeCompatibility(dir, 18, 24);
    const depEngine = result.findings.find((f) => f.ruleId === 'NX-DEP-ENGINE');
    const depNative = result.findings.find((f) => f.ruleId === 'NX-DEP-NATIVE');
    expect(depEngine).toBeDefined();
    expect(depEngine?.filePath).toBe('package-lock.json');
    expect(depNative).toBeDefined();
    expect(depNative?.title).toContain('bcrypt');
  }, 30_000);
});
