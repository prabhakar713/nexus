import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PluginManager } from '../src/plugins/manager.js';
import { EnterprisePluginRuntime, generatePluginTemplate } from '../src/plugins/enterprise-runtime.js';
import {
  INTERNAL_COMPAT_PLUGIN_MANIFEST,
  internalLegacyCryptoRule,
} from '../src/plugins/examples/internal-compat-rule-plugin.js';
import {
  CUSTOM_RECIPE_PLUGIN_MANIFEST,
  customBufferAllocRecipe,
} from '../src/plugins/examples/custom-recipe-plugin.js';
import { runCli } from './cli-harness.js';
import { registerPlugins } from '../src/cli/register-plugins.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Enterprise Plugin Architecture & Developer SDK (Task 16)', () => {
  it('activates example custom compat rule plugin, avoids comment false positives, and deduplicates against core', () => {
    const dir = makeTmp('nx-plug-rule-');
    const mgr = new PluginManager(dir);
    const rt = new EnterprisePluginRuntime(mgr);

    const rec = rt.registerAndActivate(INTERNAL_COMPAT_PLUGIN_MANIFEST);
    expect(rec.state).toBe('Active');
    rt.registerCustomRule(INTERNAL_COMPAT_PLUGIN_MANIFEST.id, internalLegacyCryptoRule);

    const res = rt.executeCustomRules({
      projectDir: dir,
      file: 'crypto.js',
      content: '// legacyCryptoHash("ignored")\nconst h = legacyCryptoHash("secret");\n',
      fromMajor: 16,
      toMajor: 24,
    });
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0].ruleId).toBe('ORG-R001');
    expect(res.findings[0].line).toBe(2);

    // Deduplication when coreKeys already contains the hit
    const deduped = rt.executeCustomRules(
      { projectDir: dir, file: 'crypto.js', content: 'legacyCryptoHash("x");', fromMajor: 16, toMajor: 24 },
      new Set(['ORG-R001|crypto.js|1']),
    );
    expect(deduped.findings).toHaveLength(0);
  });

  it('executes example custom recipe plugin safely, preserves comments, and respects shadowed locals', () => {
    const dir = makeTmp('nx-plug-recipe-');
    const mgr = new PluginManager(dir);
    const rt = new EnterprisePluginRuntime(mgr);

    rt.registerAndActivate(CUSTOM_RECIPE_PLUGIN_MANIFEST);
    rt.registerCustomRecipe(CUSTOM_RECIPE_PLUGIN_MANIFEST.id, customBufferAllocRecipe);

    const transformed = rt.executePluginRecipe(
      CUSTOM_RECIPE_PLUGIN_MANIFEST.id,
      customBufferAllocRecipe.id,
      'buf.js',
      '// keep comment\nconst b = legacyBufferAlloc(16);\n',
    );
    expect(transformed.edits).toBe(1);
    expect(transformed.text).toContain('// keep comment');
    expect(transformed.text).toContain('Buffer.alloc(16)');

    // Locally shadowed function must NOT be rewritten
    const shadowed = rt.executePluginRecipe(
      CUSTOM_RECIPE_PLUGIN_MANIFEST.id,
      customBufferAllocRecipe.id,
      'buf.js',
      'function legacyBufferAlloc(n) { return n; }\nlegacyBufferAlloc(16);\n',
    );
    expect(shadowed.edits).toBe(0);
  });

  it('enforces governance denylists, permission caps, failure isolation, and disabling', () => {
    const dir = makeTmp('nx-plug-gov-');
    const mgr = new PluginManager(dir);
    const rt = new EnterprisePluginRuntime(mgr, {
      denylist: ['bad.plugin'],
      maxAllowedPermissions: ['read-fs'],
    });

    const denied = rt.registerAndActivate({ ...INTERNAL_COMPAT_PLUGIN_MANIFEST, id: 'bad.plugin' });
    expect(denied.state).toBe('Incompatible');

    const overPerm = rt.registerAndActivate(CUSTOM_RECIPE_PLUGIN_MANIFEST);
    expect(overPerm.state).toBe('Incompatible');

    // Failure isolation: throwing rule marks plugin Failed without crashing host
    const rt2 = new EnterprisePluginRuntime(new PluginManager(dir));
    rt2.registerAndActivate(INTERNAL_COMPAT_PLUGIN_MANIFEST);
    rt2.registerCustomRule(INTERNAL_COMPAT_PLUGIN_MANIFEST.id, {
      id: 'BOOM',
      evaluate() { throw new Error('plugin crash'); },
    });
    const out = rt2.executeCustomRules({ projectDir: dir, file: 'a.js', content: 'x', fromMajor: 18, toMajor: 24 });
    expect(out.failedPlugins).toHaveLength(1);
    expect(rt2.getState(INTERNAL_COMPAT_PLUGIN_MANIFEST.id)).toBe('Failed');

    // Disabling plugin stops execution cleanly
    rt2.disable(INTERNAL_COMPAT_PLUGIN_MANIFEST.id);
    expect(rt2.getState(INTERNAL_COMPAT_PLUGIN_MANIFEST.id)).toBe('Disabled');
  });

  it('generates plugin starter template and validates manifests via nexus plugins CLI', async () => {
    const dir = makeTmp('nx-plug-cli-');
    const gen = generatePluginTemplate(path.join(dir, 'org.demo-plugin'), 'org.demo-plugin');
    expect(existsSync(gen.manifestPath)).toBe(true);
    expect(existsSync(gen.entryPath)).toBe(true);

    const val = await runCli(registerPlugins, ['plugins', 'check-manifest', gen.manifestPath, '--json']);
    expect(val.exitCode).toBe(0);
    expect(JSON.parse(val.stdout).valid).toBe(true);

    const cliCreate = await runCli(registerPlugins, ['plugins', 'create', 'org.cli-demo', '--out', dir, '--json']);
    expect(cliCreate.exitCode).toBe(0);
    expect(existsSync(path.join(dir, 'org.cli-demo', 'nexus-plugin.json'))).toBe(true);
  });
});
