import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { PluginManager } from '../src/plugins/manager.js';
import { PluginExtensionHost } from '../src/plugins/extension-host.js';
import { runRecipes } from '../src/core/runner.js';
import { runValidationPipeline, resolveMigrationLifecycleState } from '../src/healing/validation-pipeline.js';
import { analyzeBuildTooling } from '../src/ecosystem/tooling-analyzer.js';
import { runOnText as runNest } from '../src/recipes/nestjs-11.js';
import { analyseKoaNextUpgrade } from '../src/recipes/koa-next.js';
import { Project } from 'ts-morph';

describe('Final Remaining Gaps (GAP-07, GAP-10, Framework Expansion)', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-final-gaps-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('GAP-07: startNexusServer serves dashboard, /health, /api/detect, /api/audit-security with Bearer auth', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'srv-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const secret = 'nexus-http-server-signing-secret-123';
    const handle = await startNexusServer({ port: 0, authSecret: secret, allowedRoots: [dir] });
    try {
      const health = await fetch(`${handle.url}/health`);
      expect(health.status).toBe(200);
      const hJson = (await health.json()) as { ok: boolean; authRequired: boolean };
      expect(hJson.ok).toBe(true);
      expect(hJson.authRequired).toBe(true);

      const dash = await fetch(`${handle.url}/`);
      expect(dash.status).toBe(200);
      const html = await dash.text();
      expect(html).toContain('NEXUS Control Plane Dashboard');

      const unauth = await fetch(`${handle.url}/api/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir }),
      });
      expect(unauth.status).toBe(401);

      const token = issueAuthToken('auditor@bank.local', 'auditor', secret, 120);
      const authed = await fetch(`${handle.url}/api/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dir }),
      });
      expect(authed.status).toBe(200);
      const dJson = (await authed.json()) as { findings: unknown[] };
      expect(dJson.findings.length).toBeGreaterThanOrEqual(1);
    } finally {
      await handle.close();
    }
  });

  it('GAP-10: PluginExtensionHost recipes and validation hooks execute in runRecipes and runValidationPipeline', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'plug-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const x = 1;\n');

    const regDir = makeTmp();
    const pm = new PluginManager(path.join(regDir, 'plugins.json'));
    pm.register({
      id: 'corp.custom',
      name: 'Corp Custom',
      version: '1.0.0',
      author: 'Corp Platform',
      category: 'recipe',
      description: 'test plugin',
      entry: 'index.js',
      permissions: ['ast-transform', 'report'],
      supportedEngineRange: '>=0.2.0',
      supportedNodeMajors: [20, 22, 24],
    });
    pm.enable('corp.custom');
    const host = new PluginExtensionHost(pm);
    host.registerRecipe('corp.custom', {
      id: 'corp.custom.noop',
      description: 'custom plugin recipe',
      appliesTo: 24,
      risk: 'low',
      bankingSensitive: false,
      analyse: () => [],
      apply: () => 0,
    });
    host.registerValidationHook('corp.custom', {
      id: 'corp.custom.check',
      check: () => ({ ok: false, detail: 'blocked by corp policy' }),
    });

    const runRes = await runRecipes(dir, ['nexus.util-is-array'], { write: false, extensionHost: host });
    expect(runRes.recipes).toContain('corp.custom.noop');

    const valRes = await runValidationPipeline(dir, { extensionHost: host });
    expect(valRes.overallPassed).toBe(false);
    expect(valRes.stages.some((s) => s.detail.includes('corp.custom.check'))).toBe(true);
  });

  it('GAP-10: analyzeBuildTooling parses JSONC tsconfig and flags webpack/vite/jest/prettier issues', () => {
    const dir = makeTmp();
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      `{\n  // JSONC comment\n  "compilerOptions": { "target": "es2018", "moduleResolution": "node", }\n}\n`,
    );
    writeFileSync(path.join(dir, 'webpack.config.js'), 'module.exports = { plugins: [new CommonsChunkPlugin()] };\n');
    writeFileSync(path.join(dir, 'vite.config.ts'), 'export default { build: { target: "node14" } };\n');
    writeFileSync(path.join(dir, 'jest.config.js'), 'module.exports = { globals: { "ts-jest": {} } };\n');
    writeFileSync(path.join(dir, 'prettier.config.mjs'), 'const x = require("./base"); export default x;\n');

    const report = analyzeBuildTooling(dir, 24);
    expect(report.findings.some((f) => f.tool === 'typescript' && f.message.includes('es2018'))).toBe(true);
    expect(report.findings.some((f) => f.tool === 'typescript' && f.message.includes('Node10'))).toBe(true);
    expect(report.findings.some((f) => f.tool === 'webpack')).toBe(true);
    expect(report.findings.some((f) => f.tool === 'vite')).toBe(true);
    expect(report.findings.some((f) => f.tool === 'jest')).toBe(true);
    expect(report.findings.some((f) => f.tool === 'prettier' && f.status === 'incompatible')).toBe(true);
  });

  it('expands NestJS HttpModule codemod and Next.js App Router REVIEW diagnostics', () => {
    const nest = runNest('app.ts', "import { HttpModule } from '@nestjs/common';\n");
    expect(nest.edits).toBe(1);
    expect(nest.text).toContain("'@nestjs/axios'");

    const proj = new Project({ useInMemoryFileSystem: true });
    const sf = proj.createSourceFile('page.tsx', "import { useRouter } from 'next/router';\nimport Head from 'next/head';\n");
    const sites = analyseKoaNextUpgrade(sf);
    expect(sites.some((s) => s.reason.includes('nextjs-router-app-migration'))).toBe(true);
    expect(sites.some((s) => s.reason.includes('nextjs-head-metadata'))).toBe(true);
  });

  it('Phase 10: resolveMigrationLifecycleState distinguishes all 7 lifecycle states', () => {
    expect(resolveMigrationLifecycleState({ rolledBack: true })).toBe('ROLLED_BACK');
    expect(resolveMigrationLifecycleState({ analysisOnly: true })).toBe('ANALYSIS_COMPLETED');
    expect(resolveMigrationLifecycleState({ plannedOnly: true })).toBe('MIGRATION_PLANNED');
    expect(resolveMigrationLifecycleState({ transformationCompleted: true, overallPassed: false })).toBe('VALIDATION_FAILED');
    expect(resolveMigrationLifecycleState({ transformationCompleted: true, overallPassed: true, requiresManualIntervention: true })).toBe('REQUIRES_MANUAL_INTERVENTION');
    expect(resolveMigrationLifecycleState({ transformationCompleted: true, overallPassed: true })).toBe('VALIDATION_PASSED');
    expect(resolveMigrationLifecycleState({ transformationCompleted: true })).toBe('MIGRATION_APPLIED');
  });
});
