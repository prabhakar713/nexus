/**
 * Universal Ecosystem Compatibility & Multi-Fixture Tests (Phase 9).
 */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { discoverUniversalProject } from '../src/ecosystem/universal-discovery.js';
import { FrameworkAdapterRegistry } from '../src/ecosystem/framework-adapters.js';
import { analyzeBuildTooling } from '../src/ecosystem/tooling-analyzer.js';
import { lookupPackageCatalog } from '../src/ecosystem/package-catalog.js';
import { buildCompatibilityMatrix } from '../src/ecosystem/compatibility-matrix.js';
import { buildDependencyGraph } from '../src/deps/graph.js';
import { PluginManager } from '../src/plugins/manager.js';
import { PluginExtensionHost } from '../src/plugins/extension-host.js';
import { MigrationEngine } from '../src/api/index.js';

function makeTmp(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-eco-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('Phase 1-4: Universal Discovery & Framework Adapters across diverse stacks', () => {
  it('migrates Express JS (CJS) and Express TS apps end-to-end', async () => {
    const jsDir = makeTmp({
      'package.json': JSON.stringify({ name: 'express-js', version: '1.0.0', dependencies: { express: '^4.18.2' } }),
      'package-lock.json': JSON.stringify({ name: 'express-js', version: '1.0.0', lockfileVersion: 3, packages: { 'node_modules/express': { version: '4.18.2' } } }),
      'src/app.js': "const express = require('express');\nconst app = express();\napp.del('/x', (_req, res) => res.json(200, { ok: true }));\n",
    });
    const prof = await discoverUniversalProject(jsDir);
    expect(prof.topology).toBe('single-package');
    expect(prof.packageManager).toBe('npm');
    expect(prof.moduleSystem).toBe('commonjs');
    expect(prof.hasJavaScript).toBe(true);

    const engine = new MigrationEngine({ from: 18, to: 24 });
    const plan = await engine.buildExecutionPlan(jsDir);
    expect(plan.requiredRecipes).toContain('nexus.express-5');
    const mig = await engine.migrate(jsDir, { dryRun: false, force: true });
    expect(mig.totalEdits).toBeGreaterThan(0);
    expect(readFileSync(path.join(jsDir, 'src/app.js'), 'utf8')).toContain('app.delete');

    const tsDir = makeTmp({
      'package.json': JSON.stringify({ name: 'express-ts', version: '1.0.0', type: 'module', dependencies: { express: '^4.18.2' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', moduleResolution: 'NodeNext' } }),
      'src/app.ts': "import express from 'express';\nconst app = express();\napp.del('/item', (_q, s) => s.end());\n",
    });
    const tsProf = await discoverUniversalProject(tsDir);
    expect(tsProf.hasTypeScript).toBe(true);
    expect(tsProf.moduleSystem).toBe('esm');
    const tsMig = await engine.migrate(tsDir, { dryRun: false, force: true });
    expect(readFileSync(path.join(tsDir, 'src/app.ts'), 'utf8')).toContain('app.delete');

    rmSync(jsDir, { recursive: true, force: true });
    rmSync(tsDir, { recursive: true, force: true });
  });

  it('migrates Fastify and detects NestJS, Next.js, Serverless, Electron & mixed module systems', async () => {
    const fastifyDir = makeTmp({
      'package.json': JSON.stringify({ name: 'fastify-app', version: '1.0.0', dependencies: { fastify: '^4.24.0' } }),
      'src/server.mjs': "import Fastify from 'fastify';\nconst f = Fastify();\nf.listen(3000, '0.0.0.0');\n",
      'src/legacy.cjs': 'module.exports = { legacy: true };\n',
    });
    const prof = await discoverUniversalProject(fastifyDir);
    expect(prof.moduleSystem).toBe('mixed');
    const engine = new MigrationEngine({ from: 18, to: 24 });
    await engine.migrate(fastifyDir, { dryRun: false, force: true });
    expect(readFileSync(path.join(fastifyDir, 'src/server.mjs'), 'utf8')).toContain('port: 3000');
    rmSync(fastifyDir, { recursive: true, force: true });

    const ecoDir = makeTmp({
      'package.json': JSON.stringify({
        name: 'polyglot-eco',
        version: '1.0.0',
        dependencies: { '@nestjs/core': '^10.0.0', next: '^13.5.0', serverless: '^3.38.0', electron: '^28.0.0' },
      }),
      'src/index.ts': 'export {};\n',
    });
    const ecoProf = await discoverUniversalProject(ecoDir);
    const names = ecoProf.frameworks.detected.map((d) => d.displayName);
    expect(names).toContain('NestJS');
    expect(names).toContain('Next.js');
    expect(names).toContain('Serverless Framework');
    expect(names).toContain('Electron');

    const reg = new FrameworkAdapterRegistry();
    const matched = reg.matchProject(buildDependencyGraph(ecoDir), 24);
    expect(matched.some((m) => m.adapter.id === 'adapter.nestjs')).toBe(true);
    expect(matched.some((m) => m.adapter.id === 'adapter.nextjs')).toBe(true);
    rmSync(ecoDir, { recursive: true, force: true });
  });

  it('detects npm, pnpm, and Yarn workspaces & monorepo topologies', async () => {
    const npmWs = makeTmp({
      'package.json': JSON.stringify({ name: 'npm-ws', private: true, workspaces: ['packages/*'] }),
      'package-lock.json': JSON.stringify({ name: 'npm-ws', lockfileVersion: 3, packages: {} }),
      'packages/a/package.json': JSON.stringify({ name: '@ws/a', version: '1.0.0' }),
    });
    const pnpmWs = makeTmp({
      'package.json': JSON.stringify({ name: 'pnpm-ws', private: true, packageManager: 'pnpm@9.0.0' }),
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'pnpm-lock.yaml': 'lockfileVersion: 6.0\n',
      'packages/b/package.json': JSON.stringify({ name: '@ws/b', version: '1.0.0' }),
    });
    const yarnWs = makeTmp({
      'package.json': JSON.stringify({ name: 'yarn-ws', private: true, workspaces: ['apps/*'] }),
      'yarn.lock': '# yarn lockfile v1\n',
      'apps/web/package.json': JSON.stringify({ name: '@ws/web', version: '1.0.0' }),
    });

    const p1 = await discoverUniversalProject(npmWs);
    const p2 = await discoverUniversalProject(pnpmWs);
    const p3 = await discoverUniversalProject(yarnWs);
    expect(p1.topology).toBe('monorepo');
    expect(p1.packageManager).toBe('npm');
    expect(p2.topology).toBe('monorepo');
    expect(p2.packageManager).toBe('pnpm');
    expect(p3.topology).toBe('monorepo');
    expect(p3.packageManager).toBe('yarn-classic');

    rmSync(npmWs, { recursive: true, force: true });
    rmSync(pnpmWs, { recursive: true, force: true });
    rmSync(yarnWs, { recursive: true, force: true });
  });
});

describe('Phase 5-8: Tooling Configs, Package Catalog, Isolated Plugins & Matrix', () => {
  it('audits tsconfig, eslint, and babel configs', () => {
    const dir = makeTmp({
      'package.json': '{"name":"tooling","version":"1.0.0"}',
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2018', moduleResolution: 'node' } }),
      '.eslintrc.json': '{"extends":[]}',
      'babel.config.json': JSON.stringify({ presets: [['@babel/preset-env', { targets: { node: '16' } }]] }),
    });
    const rep = analyzeBuildTooling(dir, 24);
    expect(rep.detectedConfigs).toHaveLength(3);
    expect(rep.findings.length).toBeGreaterThanOrEqual(4);
    rmSync(dir, { recursive: true, force: true });
  });

  it('matches enterprise packages in Package Catalog and builds Compatibility Matrix', () => {
    const dir = makeTmp({
      'package.json': JSON.stringify({
        name: 'catalog-test',
        version: '1.0.0',
        dependencies: { pg: '^8.11.0', kafkajs: '^2.2.4', request: '^2.88.2', '@opentelemetry/api': '^1.8.0' },
      }),
    });
    const hits = lookupPackageCatalog(buildDependencyGraph(dir));
    expect(hits.some((h) => h.entry.packageName === 'pg')).toBe(true);
    expect(hits.some((h) => h.entry.packageName === 'request' && h.entry.deprecated)).toBe(true);

    const matrix = buildCompatibilityMatrix();
    expect(matrix.rows.some((r) => r.validationStatus === 'verified')).toBe(true);
    expect(matrix.rows.some((r) => r.validationStatus === 'unsupported')).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('enforces permission isolation on PluginExtensionHost', () => {
    const dir = makeTmp({ 'package.json': '{"name":"plug","version":"1.0.0"}' });
    const mgr = new PluginManager(dir);
    mgr.register({
      id: 'corp.custom-rule',
      name: 'Corp Rule',
      version: '1.0.0',
      description: 'Custom rule',
      author: 'Corp',
      category: 'policy',
      supportedEngineRange: '>=0.1.0',
      supportedNodeMajors: [24],
      permissions: ['report'],
      entry: 'index.js',
    });
    const host = new PluginExtensionHost(mgr);

    // Disabled plugin cannot register
    expect(() => host.registerOrgPolicy('corp.custom-rule', { id: 'p1', requireBankingApproval: true, blockedPackages: [] })).toThrow(/disabled/);

    mgr.enable('corp.custom-rule');
    // Lacks ast-transform permission
    expect(() => host.registerRecipe('corp.custom-rule', { id: 'x', description: 'x', appliesTo: 24, risk: 'low', bankingSensitive: false, analyse: () => [], apply: () => 0 })).toThrow(/ast-transform/);
    // Has report permission
    host.registerOrgPolicy('corp.custom-rule', { id: 'p1', requireBankingApproval: true, blockedPackages: ['request'] });
    expect(host.getExtensions().orgPolicies).toHaveLength(1);
    rmSync(dir, { recursive: true, force: true });
  });
});
