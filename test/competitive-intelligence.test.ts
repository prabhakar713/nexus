import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildModuleSymbolGraph, updateFileInGraph } from '../src/intelligence/module-graph.js';
import { compareMigrationPaths } from '../src/intelligence/path-planner.js';
import { runAccuracyBenchmark } from '../src/intelligence/differential.js';
import { buildBoundedGuidance } from '../src/intelligence/ai-advisor.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 11 Competitive Engineering & Code Intelligence', () => {
  it('buildModuleSymbolGraph resolves internal imports, cycles, dynamic loads, and incremental updates', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-mod-graph-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src', 'a.ts'), `import { b } from './b.js';\nexport const a = () => b();\n`);
    writeFileSync(path.join(dir, 'src', 'b.ts'), `import { a } from './a.js';\nexport const b = () => a;\nconst dyn = require(nameVar);\n`);

    try {
      const g = await buildModuleSymbolGraph(dir);
      expect(g.nodes['src/a.ts']?.exports).toContain('a');
      expect(g.nodes['src/a.ts']?.internalImports).toContain('src/b.ts');
      expect(g.internalCycles.length).toBeGreaterThan(0);
      expect(g.nodes['src/b.ts']?.dynamicLoads).toHaveLength(1);

      // Incremental update breaks the cycle
      const g2 = updateFileInGraph(g, 'src/b.ts', `export const b = () => 42;\n`);
      expect(g2.internalCycles).toHaveLength(0);

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'module-graph', dir, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).schema).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('compareMigrationPaths recommends sequential for Node 14/native services and direct for clean Node 20 services', async () => {
    const cleanDir = mkdtempSync(path.join(tmpdir(), 'nx-path-clean-'));
    mkdirSync(path.join(cleanDir, 'src'), { recursive: true });
    writeFileSync(path.join(cleanDir, 'package.json'), JSON.stringify({ name: 'clean', version: '1.0.0', engines: { node: '>=20' } }));
    writeFileSync(path.join(cleanDir, 'src', 'index.js'), 'export const ok = true;\n');

    const legacyDir = mkdtempSync(path.join(tmpdir(), 'nx-path-legacy-'));
    mkdirSync(path.join(legacyDir, 'src'), { recursive: true });
    writeFileSync(path.join(legacyDir, 'package.json'), JSON.stringify({ name: 'legacy', version: '1.0.0', engines: { node: '>=14' } }));
    writeFileSync(path.join(legacyDir, 'src', 'index.js'), "const crypto = require('crypto');\ncrypto.createCipher('aes-128-cbc', 'k');\n");

    try {
      const cleanPlan = await compareMigrationPaths(cleanDir, 20, 24);
      expect(cleanPlan.recommendedMode).toBe('direct');

      const legacyPlan = await compareMigrationPaths(legacyDir, 14, 24);
      expect(legacyPlan.recommendedMode).toBe('sequential');

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'path-plan', legacyDir, '--from', '14', '--to', '24', '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).recommendedMode).toBe('sequential');
    } finally {
      rmSync(cleanDir, { recursive: true, force: true });
      rmSync(legacyDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('runAccuracyBenchmark measures real 100% accuracy and idempotency on positive & negative recipe cases', () => {
    const rep = runAccuracyBenchmark([
      {
        id: 'pos-util', recipeId: 'nexus.util-is-array', file: 'a.js',
        input: "const util = require('util');\nutil.isArray(x);\n",
        shouldChange: true, expectedContains: 'Array.isArray(x)',
      },
      {
        id: 'neg-util', recipeId: 'nexus.util-is-array', file: 'b.js',
        input: "const util = { isArray: () => false };\nutil.isArray(x);\n",
        shouldChange: false,
      },
      {
        id: 'pos-express', recipeId: 'nexus.express-5', file: 'c.js',
        input: "const express = require('express');\nconst app = express();\napp.del('/x', (req, res) => res.json(200, { ok: true }));\n",
        shouldChange: true, expectedContains: 'app.delete(',
      },
      {
        id: 'pos-fastify', recipeId: 'nexus.fastify-5', file: 'd.js',
        input: "const fastify = require('fastify')();\nfastify.listen(3000);\n",
        shouldChange: true, expectedContains: '{ port: 3000 }',
      },
    ]);

    expect(rep.totalCases).toBe(4);
    expect(rep.accuracyRate).toBe(1);
    expect(rep.falsePositiveRate).toBe(0);
    expect(rep.falseNegativeRate).toBe(0);
    expect(rep.idempotencyRate).toBe(1);
  });

  it('buildBoundedGuidance validates AI candidates and rejects invalid syntax', () => {
    const valid = buildBoundedGuidance({
      ruleId: 'NX-R009',
      message: 'Replace util.isArray',
      filePath: 'a.ts',
      beforeText: 'export const f = (x: unknown[]) => x.length;\n',
      candidateText: 'export const f = (x: unknown[]) => Array.isArray(x);\n',
    });
    expect(valid.validated).toBe(true);
    expect(valid.requiresHumanApproval).toBe(true);

    const invalid = buildBoundedGuidance({
      ruleId: 'NX-R009',
      message: 'Bad syntax',
      filePath: 'a.ts',
      beforeText: 'export const f = (x: number) => x + 1;\n',
      candidateText: 'export const f = (x: number) => x + ;\n',
    });
    expect(invalid.validated).toBe(false);
    expect(invalid.candidateCode).toBeUndefined();
  });
});
