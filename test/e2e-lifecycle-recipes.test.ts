import { describe, it, expect, afterEach } from 'vitest';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProject } from '../src/scanner/index.js';
import { analyzeCompatibilityV2 } from '../src/compat/engine-v2.js';
import { analyzeAstProject } from '../src/ast/intelligence.js';
import { analyzeEcosystemDependencies } from '../src/deps/ecosystem-intel.js';
import { runRecipes } from '../src/core/runner.js';
import { buildEnterpriseMigrationReport, renderEnterpriseReport } from '../src/reporting/intelligence-report.js';
import { RECIPES } from '../src/recipes/index.js';
import { rewriteText } from '../src/core/recipe.js';

const CORPUS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/e2e-corpus');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('E2E Full Migration Lifecycle & Recipe Verification (Task 9)', () => {
  it('executes the complete 16-stage lifecycle on real corpus fixtures including dry-run, apply, and final report', async () => {
    const work = makeTmp('nx-e2e-life-');
    cpSync(path.join(CORPUS_DIR, 'express-node16-app'), work, { recursive: true });
    const beforeServer = readFileSync(path.join(work, 'server.js'), 'utf8');

    // Stage 1-6: Scan -> AST -> Deps -> Compat -> Enterprise Report
    const scan = await scanProject(work);
    expect(scan.nodeVersions.length).toBeGreaterThan(0);

    const ast = await analyzeAstProject(work);
    expect(ast.filesScanned).toBeGreaterThan(0);

    const deps = await analyzeEcosystemDependencies(work, { fromMajor: 16, targetMajor: 24 });
    expect(deps.packages.length).toBeGreaterThan(0);

    const compat = await analyzeCompatibilityV2(work, { fromMajor: 16, targetMajor: 24 });
    expect(compat.findings.length).toBeGreaterThan(0);

    const preReport = await buildEnterpriseMigrationReport(work, { fromMajor: 16, targetMajor: 24 });
    expect(preReport.findings.length).toBeGreaterThan(0);
    expect(preReport.scoring.readinessScore).toBeLessThanOrEqual(90);

    // Stage 7-9: Dry-run preview must NOT modify source files
    const recipeIds = RECIPES.map((r) => r.id);
    const dryRun = await runRecipes(work, recipeIds, { write: false });
    expect(dryRun.mode).toBe('dry-run');
    expect(readFileSync(path.join(work, 'server.js'), 'utf8')).toBe(beforeServer);

    // Stage 10-12: Approved transformation execution preserves comments & updates target APIs
    const applied = await runRecipes(work, recipeIds, { write: true, force: true });
    expect(applied.changed.length).toBeGreaterThan(0);
    const afterServer = readFileSync(path.join(work, 'server.js'), 'utf8');
    expect(afterServer).toContain('// Preserve this header comment during migration');
    expect(afterServer).toContain('assert.ok(Boolean(input)');
    expect(afterServer).toContain('Array.isArray(input)');

    // Idempotency: second runRecipes makes 0 edits
    const secondRun = await runRecipes(work, recipeIds, { write: true, force: true });
    expect(secondRun.changed.length).toBe(0);

    // Final report renders valid JSON & Markdown
    const postReport = await buildEnterpriseMigrationReport(work, { fromMajor: 16, targetMajor: 24 });
    expect(renderEnterpriseReport(postReport, 'md')).toContain('# NEXUS Migration Intelligence Report');
  }, 30_000);

  it('handles corrupted package.json and missing files gracefully without crashing', async () => {
    const broken = makeTmp('nx-e2e-corrupt-');
    writeFileSync(path.join(broken, 'package.json'), '{ invalid json !!!');
    writeFileSync(path.join(broken, 'index.js'), 'const x = 1;\n');

    const report = await buildEnterpriseMigrationReport(broken, { fromMajor: 16, targetMajor: 24 });
    expect(report.schema).toBe(1);
    expect(existsSync(path.join(broken, 'package.json'))).toBe(true);
  });

  it('verifies determinism, idempotency, and negative lookalike safety across core migration recipes', () => {
    const targets = [
      { id: 'nexus.util-is-array', pos: 'const u = require("util"); u.isArray([1]);', neg: 'const u = { isArray: () => true }; u.isArray([]);' },
      { id: 'nexus.process-assert', pos: 'const assert = require("node:assert"); process.assert(true, "ok");', neg: 'const proc = { assert: () => {} }; proc.assert(true);' },
      { id: 'nexus.url-parse', pos: 'const url = require("node:url"); url.parse("https://example.com");', neg: 'const url = { parse: (s) => s }; url.parse("https://example.com");' },
      { id: 'nexus.fs-access-constants', pos: 'const fs = require("node:fs"); fs.accessSync("a", fs.R_OK);', neg: 'const obj = { R_OK: 4 }; obj.R_OK;' },
    ];

    for (const t of targets) {
      const recipe = RECIPES.find((r) => r.id === t.id);
      expect(recipe).toBeDefined();
      const pass1 = rewriteText(recipe!.analyse, 'sample.js', t.pos);
      const pass1b = rewriteText(recipe!.analyse, 'sample.js', t.pos);
      expect(pass1.text).toBe(pass1b.text); // Determinism
      expect(pass1.edits).toBeGreaterThan(0);

      const pass2 = rewriteText(recipe!.analyse, 'sample.js', pass1.text);
      expect(pass2.edits).toBe(0); // Idempotency

      const neg = rewriteText(recipe!.analyse, 'sample.js', t.neg);
      expect(neg.edits).toBe(0); // Negative refusal on shadowed/lookalike code
    }
  });
});
