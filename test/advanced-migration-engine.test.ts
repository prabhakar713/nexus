/**
 * Comprehensive tests for the Advanced, Intelligent Node.js Migration Engine (Phases 1-9).
 */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Project } from 'ts-morph';
import { defineRecipe, evaluatePreconditions, rewriteText } from '../src/core/recipe.js';
import { orderRecipesByDependency } from '../src/recipes/all.js';
import {
  generateEditSourceMap,
  transformCallbackToPromisify,
  transformCjsToEsm,
  transformImportToNodeProtocol,
} from '../src/core/ast-transforms.js';
import { nodeProtocolRecipe } from '../src/recipes/node-protocol.js';
import { analyzeSemanticCompatibility } from '../src/compat/semantic.js';
import { analyzeDependencyIntelligence } from '../src/deps/intelligence.js';
import { buildMigrationExecutionPlan } from '../src/intelligence/migration-planner.js';
import { orchestrateMigration } from '../src/core/orchestrator.js';
import { formatPreviewText, generateMigrationPreview } from '../src/core/preview.js';
import { runValidationPipeline } from '../src/healing/validation-pipeline.js';
import { runRecipeFixtureTests } from '../src/sdk/index.js';
import { runLargeRepoBenchmark } from '../src/enterprise/benchmark.js';
import { MigrationEngine } from '../src/api/index.js';

function makeTmpProject(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-adv-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('Phase 1: Standardized Recipe Contract & Dependency Ordering', () => {
  it('evaluates minNode/maxNode and predicate preconditions', () => {
    const r = defineRecipe(
      {
        id: 'test.precond',
        description: 'test',
        appliesTo: 20,
        risk: 'low',
        bankingSensitive: false,
        preconditions: { minNode: 18, maxNode: 24 },
      },
      () => [],
    );
    expect(evaluatePreconditions(r, { effectiveNode: '18.0.0' }).ok).toBe(true);
    expect(evaluatePreconditions(r, { effectiveNode: '16.0.0' }).ok).toBe(false);
    expect(evaluatePreconditions(r, { effectiveNode: '25.0.0' }).ok).toBe(false);
  });

  it('orders recipes topologically by dependsOn and priority, and rejects cycles', () => {
    const a = { id: 'a', dependsOn: ['b'], priority: 100, appliesTo: 18 };
    const b = { id: 'b', dependsOn: [], priority: 1, appliesTo: 20 };
    const c = { id: 'c', dependsOn: [], priority: 50, appliesTo: 18 };
    const ordered = orderRecipesByDependency([a, b, c]);
    expect(ordered.map((x) => x.id)).toEqual(['c', 'b', 'a']);

    const cyc1 = { id: 'x', dependsOn: ['y'] };
    const cyc2 = { id: 'y', dependsOn: ['x'] };
    expect(() => orderRecipesByDependency([cyc1, cyc2])).toThrow(/Circular recipe dependency/);
  });
});

describe('Phase 2: Advanced AST Transformation Engine', () => {
  it('rewrites bare built-in imports/requires to node: protocol while preserving comments & formatting', () => {
    const input = [
      '// leading comment',
      "import fs from 'fs';",
      'const pathMod = require("path");',
      "import express from 'express'; // keep 3rd party",
      '',
    ].join('\n');
    const r = rewriteText(transformImportToNodeProtocol, 'a.ts', input);
    expect(r.edits).toBe(2);
    expect(r.text).toContain('// leading comment');
    expect(r.text).toContain("import fs from 'node:fs';");
    expect(r.text).toContain('require("node:path")');
    expect(r.text).toContain("import express from 'express'; // keep 3rd party");

    // Idempotent second pass
    const second = rewriteText(transformImportToNodeProtocol, 'a.ts', r.text);
    expect(second.edits).toBe(0);
  });

  it('transforms static CJS require/exports to ESM and flags __dirname as REVIEW', () => {
    const input = [
      "const fs = require('node:fs');",
      "const { join } = require('node:path');",
      'const here = __dirname;',
      'module.exports = { fs, join, here };',
      '',
    ].join('\n');
    const r = rewriteText(transformCjsToEsm, 'mod.js', input);
    expect(r.text).toContain("import fs from 'node:fs';");
    expect(r.text).toContain("import { join } from 'node:path';");
    expect(r.text).toContain('export default { fs, join, here };');
    expect(r.sites.some((s) => s.confidence === 'REVIEW' && s.reason.includes('__dirname'))).toBe(true);
  });

  it('detects legacy fs callback pattern for promisify REVIEW and builds V3 source map', () => {
    const code = "fs.readFile('a.txt', (err, data) => console.log(err, data));\n";
    const proj = new Project({ useInMemoryFileSystem: true });
    const sf = proj.createSourceFile('cb.js', code);
    const sites = transformCallbackToPromisify(sf);
    expect(sites.some((s) => s.reason === 'callback-to-fs-promises')).toBe(true);

    const sm = generateEditSourceMap('a.ts', "import fs from 'fs';\n", "import fs from 'node:fs';\n", [
      { start: 15, end: 19, text: "'node:fs'" },
    ]);
    expect(sm.version).toBe(3);
    expect(sm.ranges).toHaveLength(1);
    expect(sm.ranges[0]!.beforeStartLine).toBe(1);
  });
});

describe('Phase 3: Semantic Code Analysis (4 tiers)', () => {
  it('classifies safe-auto, manual, and unsupported scenarios', async () => {
    const dir = makeTmpProject({
      'package.json': JSON.stringify({ name: 'sem-test', version: '1.0.0', engines: { node: '12.0.0' } }),
      'src/app.ts': "import { parse } from 'url';\nexport const u = parse('https://example.com');\nexport const d = parse(process.env.URL || '');\n",
    });
    const rep = await analyzeSemanticCompatibility(dir, 12, 24);
    expect(rep.counts['safe-auto']).toBeGreaterThan(0);
    expect(rep.counts.manual).toBeGreaterThan(0);
    expect(rep.counts.unsupported).toBeGreaterThan(0);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 4: Dependency Intelligence', () => {
  it('inspects lockfile, exports map, deprecation & replacement hints', async () => {
    const dir = makeTmpProject({
      'package.json': JSON.stringify({
        name: 'dep-intel-test',
        version: '1.0.0',
        dependencies: { request: '^2.88.2', 'modern-pkg': '^1.0.0' },
      }),
      'package-lock.json': JSON.stringify({
        name: 'dep-intel-test',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'dep-intel-test', version: '1.0.0', dependencies: { request: '^2.88.2', 'modern-pkg': '^1.0.0' } },
          'node_modules/request': { version: '2.88.2', deprecated: 'request has been deprecated' },
          'node_modules/modern-pkg': { version: '1.0.0' },
        },
      }),
      'node_modules/modern-pkg/package.json': JSON.stringify({
        name: 'modern-pkg',
        version: '1.0.0',
        exports: { '.': './index.js', './utils': './utils.js' },
      }),
      'src/index.ts': 'export {};\n',
    });
    const intel = await analyzeDependencyIntelligence(dir, 18, 24);
    expect(intel.totalPackages).toBe(2);
    expect(intel.replacementRequired.some((r) => r.name === 'request')).toBe(true);
    expect(intel.graph.nodes['modern-pkg']?.exportsSubpaths).toEqual(['.', './utils']);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 5: Unified Migration Planner', () => {
  it('builds a full MigrationExecutionPlan before modifying files', async () => {
    const dir = makeTmpProject({
      'package.json': JSON.stringify({ name: 'plan-test', version: '1.0.0', engines: { node: '>=16' } }),
      'src/index.ts': "import fs from 'fs';\nexport const ok = Boolean(fs);\n",
    });
    const engine = new MigrationEngine({ from: 16, to: 24 });
    const plan = await engine.buildExecutionPlan(dir);
    expect(plan.fromMajor).toBe(16);
    expect(plan.toMajor).toBe(24);
    expect(plan.recommendedPath).toBe('sequential');
    expect(plan.steps).toHaveLength(5);
    expect(plan.requiredRecipes.length).toBeGreaterThan(0);
    expect(plan.validationStrategy.length).toBeGreaterThan(0);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 6: Conflict Detection & Checkpointed Orchestration', () => {
  it('rejects mutually exclusive recipes and executes dependency-ordered waves idempotently', async () => {
    const dir = makeTmpProject({
      'package.json': JSON.stringify({ name: 'orch-test', version: '1.0.0' }),
      'src/a.ts': "import fs from 'fs';\nexport const x = Boolean(fs);\n",
    });

    const r1 = defineRecipe(
      { id: 'test.r1', description: 'r1', appliesTo: 18, risk: 'low', bankingSensitive: false, conflictsWith: ['test.r2'] },
      () => [],
    );
    const r2 = defineRecipe(
      { id: 'test.r2', description: 'r2', appliesTo: 18, risk: 'low', bankingSensitive: false },
      () => [],
    );

    const blocked = await orchestrateMigration(dir, ['test.r1', 'test.r2'], {
      write: false,
      recipeImpl: [r1, r2],
    });
    expect(blocked.conflicts.some((c) => c.kind === 'mutual-exclusion')).toBe(true);
    expect(blocked.finalReport).toBeNull();

    // Multi-wave execution with write + idempotency check
    const orch = await orchestrateMigration(dir, ['nexus.node-protocol'], {
      write: true,
      force: true,
      verifyIdempotency: true,
    });
    expect(orch.conflicts).toHaveLength(0);
    expect(orch.idempotent).toBe(true);
    expect(readFileSync(path.join(dir, 'src/a.ts'), 'utf8')).toContain("import fs from 'node:fs';");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 7: Advanced Dry-Run & Change Preview', () => {
  it('displays before/after code, risk, recipe, reason, and does not modify disk', async () => {
    const original = "import fs from 'fs';\nimport { parse } from 'url';\nconst u = parse('https://example.com');\n";
    const dir = makeTmpProject({
      'package.json': JSON.stringify({ name: 'prev-test', version: '1.0.0' }),
      'src/app.ts': original,
    });

    const engine = new MigrationEngine({ from: 18, to: 24 });
    const prev = await engine.preview(dir, { recipeIds: ['nexus.node-protocol', 'nexus.url-parse'] });
    expect(prev.dryRun).toBe(true);
    expect(prev.filesThatWillChange).toHaveLength(1);
    expect(prev.totalEdits).toBe(3);
    const text = formatPreviewText(prev);
    expect(text).toContain('nexus.node-protocol');
    expect(text).toContain('nexus.url-parse');
    // Must not modify source project
    expect(readFileSync(path.join(dir, 'src/app.ts'), 'utf8')).toBe(original);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 8: 8-Stage Validation & Quality Gates', () => {
  it('separates syntax, deps, framework, script stages, and blocks on syntax error', async () => {
    const dir = makeTmpProject({
      'package.json': JSON.stringify({ name: 'val-test', version: '1.0.0' }),
      'src/broken.ts': 'const x = (((;\n',
    });
    const engine = new MigrationEngine({ from: 18, to: 24 });
    const val = await engine.validateMigration(dir, { executeScripts: false });
    expect(val.transformationCompleted).toBe(true);
    expect(val.syntaxPassed).toBe(false);
    expect(val.overallPassed).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 9: Recipe Fixture Categories & Large Repo Benchmark', () => {
  it('runs categorized positive, negative, edge, and regression fixtures with idempotency', () => {
    const res = runRecipeFixtureTests(nodeProtocolRecipe, [
      { name: 'bare fs import', category: 'positive', code: "import fs from 'fs';\n", expected: "import fs from 'node:fs';\n", shouldChange: true },
      { name: 'third-party express', category: 'negative', code: "import express from 'express';\n", shouldChange: false },
      { name: 'subpath fs/promises', category: 'edge', code: "import fsp from 'fs/promises';\n", expected: "import fsp from 'node:fs/promises';\n", shouldChange: true },
      { name: 'already node:fs', category: 'regression', code: "import fs from 'node:fs';\n", shouldChange: false },
    ]);
    expect(res.passed).toBe(true);
    expect(res.byCategory.positive.passed).toBe(1);
    expect(res.byCategory.negative.passed).toBe(1);
    expect(res.byCategory.edge.passed).toBe(1);
    expect(res.byCategory.regression.passed).toBe(1);
  });

  it('benchmarks synthetic 100-file repository transformation throughput', async () => {
    const bench = await runLargeRepoBenchmark(100);
    expect(bench.fileCount).toBe(100);
    expect(bench.totalEdits).toBe(150);
    expect(bench.errorsCount).toBe(0);
    expect(bench.elapsedMs).toBeGreaterThan(0);
  });
});
