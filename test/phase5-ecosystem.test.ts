import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { MigrationEngine, startNexusServer } from '../src/api/index.js';
import { scaffoldRecipeFiles } from '../src/sdk/index.js';
import { PluginManager, PluginExtensionHost } from '../src/plugins/manager.js';
import { generateCiCdTemplate } from '../src/enterprise/cicd.js';

describe('Phase 5: Developer Ecosystem, Extensibility & Integration Contracts', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p5-eco-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('Scenario A & B: MigrationEngine supports onProgress callbacks and AbortSignal cancellation', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'eco-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const engine = new MigrationEngine({ from: 18, to: 24 });
    const stages: string[] = [];
    const res = await engine.migrate(dir, {
      dryRun: true,
      onProgress: (stage) => stages.push(stage),
    });
    expect(res.totalEdits).toBe(1);
    expect(stages).toEqual(['migrate:start', 'migrate:done']);

    const ac = new AbortController();
    ac.abort();
    await expect(engine.analyze(dir, { signal: ac.signal })).rejects.toThrow(/cancelled/i);
  });

  it('Scenario C & D: scaffoldRecipeFiles generates real assertions and enbd-nexus/plugins exports PluginExtensionHost', () => {
    const files = scaffoldRecipeFiles('corp.my-rule');
    expect(files.testSource).toContain('rewriteText');
    expect(files.testSource).not.toContain('expect(true).toBe(true)');

    const dir = makeTmp();
    const pm = new PluginManager(path.join(dir, 'plugins.json'));
    const host = new PluginExtensionHost(pm);
    expect(host.getExtensions().recipes).toEqual([]);
  });

  it('Scenario E & CLI: supports bitbucket-pipelines CI template and bash/zsh shell completion', () => {
    const bb = generateCiCdTemplate('bitbucket-pipelines', 24);
    expect(bb).toContain('image: node:24-alpine');
    expect(bb).toContain('pull-requests:');

    const cliBin = path.resolve(process.cwd(), 'dist/cli/index.js');
    const zsh = execFileSync(process.execPath, [cliBin, 'completion', 'zsh'], { encoding: 'utf8' });
    expect(zsh).toContain('#compdef nexus enbd-nexus');

    const bbCli = execFileSync(process.execPath, [cliBin, 'cicd', 'bitbucket-pipelines', '--to', '24'], { encoding: 'utf8' });
    expect(bbCli).toContain('image: node:24-alpine');
  });

  it('Scenario F & OpenAPI: server exposes /openapi.json, X-Correlation-Id, and rate limiting', async () => {
    const handle = await startNexusServer({ port: 0, rateLimitPerMin: 2 });
    try {
      const r1 = await fetch(`${handle.url}/openapi.json`, { headers: { 'X-Correlation-Id': 'corr-test-1', Authorization: `Bearer ${handle.authToken}` } });
      expect(r1.status).toBe(200);
      expect(r1.headers.get('x-correlation-id')).toBe('corr-test-1');
      const spec = (await r1.json()) as { openapi: string; paths: Record<string, unknown> };
      expect(spec.openapi).toBe('3.1.0');
      expect(Object.keys(spec.paths)).toContain('/api/copilot');

      const r2 = await fetch(`${handle.url}/health`);
      expect(r2.status).toBe(200);

      const r3 = await fetch(`${handle.url}/health`);
      expect(r3.status).toBe(429);
    } finally {
      await handle.close();
    }
  });
});
