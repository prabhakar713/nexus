import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  PluginManager,
  PluginExtensionHost,
  defineNexusPlugin,
  checkSdkCompatibility,
  runPluginModuleIsolated,
  resolvePluginDependencies,
  signPluginPayload,
  verifyPluginSignature,
  evaluateEnterprisePluginPolicy,
  certifyPlugin,
  LocalPluginRegistry,
  nodeLegacyCleanupPlugin,
  utilLogRecipe,
} from '../src/plugins/manager.js';
import { runRecipes } from '../src/core/runner.js';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';

describe('Phase 11: Universal Plugin Ecosystem, SDK, Isolation, Trust & Registry', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p11-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('validates SDK compatibility and enforces defineNexusPlugin contracts', () => {
    expect(checkSdkCompatibility('^1.0.0').compatible).toBe(true);
    expect(checkSdkCompatibility('^9.0.0').compatible).toBe(false);
    expect(() =>
      defineNexusPlugin({
        meta: {
          id: 'bad-sdk-plugin',
          name: 'Bad SDK',
          version: '1.0.0',
          author: 'Test',
          description: 'Incompatible SDK range',
          category: 'recipe',
          sdkVersionRange: '^9.0.0',
        },
        register() {},
      }),
    ).toThrow(/NEXUS Plugin SDK/i);
  });

  it('isolates untrusted plugin execution in child process (stripped secrets & timeout)', async () => {
    const dir = makeTmp();
    const secretFile = path.join(dir, 'secret-check.mjs');
    writeFileSync(
      secretFile,
      `export function run(input) { return { received: input, leakedSecret: process.env.NEXUS_TEST_SECRET ?? null }; }\n`,
    );

    process.env.NEXUS_TEST_SECRET = 'super-secret-token';
    try {
      const res = await runPluginModuleIsolated(secretFile, 'run', { x: 1 }, { timeoutMs: 4_000 });
      expect(res.ok).toBe(true);
      expect((res.data as { leakedSecret: string | null }).leakedSecret).toBeNull();
    } finally {
      delete process.env.NEXUS_TEST_SECRET;
    }

    const hangFile = path.join(dir, 'hang.mjs');
    writeFileSync(hangFile, `export async function run() { await new Promise((r) => setTimeout(r, 5000)); return {}; }\n`);
    const timed = await runPluginModuleIsolated(hangFile, 'run', {}, { timeoutMs: 250 });
    expect(timed.ok).toBe(false);
    expect(timed.timedOut).toBe(true);
  });

  it('resolves plugin dependencies deterministically and detects cycles, missing deps, and recipe collisions', () => {
    const baseMeta = {
      name: 'P',
      version: '1.0.0',
      author: 'A',
      description: 'Desc here',
      category: 'recipe' as const,
      sdkVersionRange: '^1.0.0',
      nexusCoreVersionRange: '^1.0.0',
      permissions: ['ast-transform' as const],
      capabilities: [],
    };

    const okRes = resolvePluginDependencies([
      { meta: { ...baseMeta, id: 'plugin-b', dependencies: { 'plugin-a': '^1.0.0' } }, providedRecipeIds: ['r-b'] },
      { meta: { ...baseMeta, id: 'plugin-a', dependencies: {} }, providedRecipeIds: ['r-a'] },
    ]);
    expect(okRes.ok).toBe(true);
    expect(okRes.loadOrder).toEqual(['plugin-a', 'plugin-b']);

    const badRes = resolvePluginDependencies([
      { meta: { ...baseMeta, id: 'p-1', dependencies: { 'p-2': '^1.0.0' } }, providedRecipeIds: ['dup-recipe'] },
      { meta: { ...baseMeta, id: 'p-2', dependencies: { 'p-1': '^1.0.0', 'missing-p': '^1.0.0' } }, providedRecipeIds: ['dup-recipe'] },
    ]);
    expect(badRes.ok).toBe(false);
    expect(badRes.conflicts.map((c) => c.kind)).toEqual(
      expect.arrayContaining(['circular-dependency', 'missing-dependency', 'recipe-collision']),
    );
  });

  it('enforces HMAC signatures, enterprise prod vs dev policies, and Level 1-5 certification', () => {
    const payload = 'export const plugin = 1;';
    const secret = 'enterprise-signing-key-123';
    const sig = signPluginPayload(payload, secret);
    expect(verifyPluginSignature(payload, sig, secret)).toBe(true);
    expect(verifyPluginSignature('tampered', sig, secret)).toBe(false);

    const meta = nodeLegacyCleanupPlugin.meta;
    const devPolicy = { environment: 'development' as const, allowedPublishers: [], blockedPluginIds: [], approvedPluginVersions: {}, requireSignatureInProd: true };
    const prodPolicy = { environment: 'production' as const, allowedPublishers: ['NEXUS Core Team'], blockedPluginIds: [], approvedPluginVersions: { [meta.id]: ['1.0.0'] }, requireSignatureInProd: true };

    expect(evaluateEnterprisePluginPolicy(meta, 'under-review', devPolicy, false).allowed).toBe(true);
    expect(evaluateEnterprisePluginPolicy(meta, 'under-review', prodPolicy, true).allowed).toBe(false);
    expect(evaluateEnterprisePluginPolicy(meta, 'approved', prodPolicy, true).allowed).toBe(true);

    expect(certifyPlugin({ manifestValid: true, functionalTestsPassed: true, compatibilityVerified: true, securityIsolationPassed: true, enterprisePolicyApproved: true }).level).toBe(5);
    expect(certifyPlugin({ manifestValid: true, functionalTestsPassed: false, compatibilityVerified: false, securityIsolationPassed: false, enterprisePolicyApproved: false }).level).toBe(1);
  });

  it('executes first-party nodeLegacyCleanupPlugin end-to-end and manages local registry + CLI + /api/plugins', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p11-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'app.js'), "const util = require('util');\nutil.log('booting');\n");

    const mgr = new PluginManager(dir);
    mgr.register({
      id: nodeLegacyCleanupPlugin.meta.id,
      name: nodeLegacyCleanupPlugin.meta.name,
      version: nodeLegacyCleanupPlugin.meta.version,
      author: nodeLegacyCleanupPlugin.meta.author,
      description: nodeLegacyCleanupPlugin.meta.description,
      category: 'recipe',
      supportedEngineRange: '^1.0.0',
      supportedNodeMajors: [18, 20, 22, 24],
      entry: './index.js',
      permissions: ['ast-transform', 'report'],
    });
    mgr.enable(nodeLegacyCleanupPlugin.meta.id);

    const host = new PluginExtensionHost(mgr);
    nodeLegacyCleanupPlugin.register({
      pluginId: nodeLegacyCleanupPlugin.meta.id,
      sdkVersion: '1.0.0',
      config: {},
      log() {},
      registerRecipe: (r) => host.registerRecipe(nodeLegacyCleanupPlugin.meta.id, r),
      registerFrameworkAdapter: (a) => host.registerFrameworkAdapter(nodeLegacyCleanupPlugin.meta.id, a),
      registerDependencyRule: (d) => host.registerDependencyRule(nodeLegacyCleanupPlugin.meta.id, d),
      registerValidationHook: (h) => host.registerValidationHook(nodeLegacyCleanupPlugin.meta.id, h),
      registerOrgPolicy: (p) => host.registerOrgPolicy(nodeLegacyCleanupPlugin.meta.id, p),
      registerReporter() {},
      registerAnalyzer() {},
    });

    const report = await runRecipes(dir, [utilLogRecipe.id], { write: true, force: true, extensionHost: host });
    expect(report.changed).toHaveLength(1);
    expect(readFileSync(path.join(dir, 'app.js'), 'utf8')).toContain("console.log('booting')");

    // CLI init + validate + LocalPluginRegistry publish/search/install/revoke
    const work = makeTmp();
    const initRes = spawnSync('node', ['dist/cli/index.js', 'plugins', 'init', 'custom-corp-plugin', '--out', work, '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(initRes.status).toBe(0);

    const pluginSrc = path.join(work, 'custom-corp-plugin');
    const valRes = spawnSync('node', ['dist/cli/index.js', 'plugins', 'validate', pluginSrc, '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(valRes.status).toBe(0);

    const reg = new LocalPluginRegistry(path.join(work, 'reg'));
    reg.publishLocal(pluginSrc);
    expect(reg.search('custom-corp-plugin')).toHaveLength(1);
    const installDir = path.join(work, 'installed');
    reg.install('custom-corp-plugin', installDir);
    expect(reg.revoke('custom-corp-plugin')).toBe(1);
    expect(() => reg.install('custom-corp-plugin', installDir)).toThrow(/revoked/i);

    // /api/plugins endpoint
    const secret = 'p11-server-secret-123456';
    const handle = await startNexusServer({ port: 0, authSecret: secret, allowedRoots: [dir] });
    try {
      const token = issueAuthToken('auditor@bank.local', 'auditor', secret, 120);
      const res = await fetch(`${handle.url}/api/plugins?dir=${encodeURIComponent(dir)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { plugins: Array<{ manifest: { id: string } }> };
      expect(body.plugins.some((p) => p.manifest.id === nodeLegacyCleanupPlugin.meta.id)).toBe(true);
    } finally {
      await handle.close();
    }
  });
});
