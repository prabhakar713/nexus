import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 10 Productization: Built-Dist API, SDK, Project Config & Plugins', () => {
  it('emits TypeScript .d.ts declarations and runs createMigrationEngine from built dist/api/index.js', async () => {
    expect(existsSync(path.resolve('dist/api/index.d.ts'))).toBe(true);
    expect(existsSync(path.resolve('dist/sdk/index.d.ts'))).toBe(true);
    expect(existsSync(path.resolve('dist/plugins/manager.d.ts'))).toBe(true);

    const apiMod = (await import(pathToFileURL(path.resolve('dist/api/index.js')).href)) as {
      createMigrationEngine: (opts: { projectPath: string; sourceNodeVersion?: number; targetNodeVersion?: number }) => {
        on(ev: string, fn: (p: { stage: string }) => void): void;
        analyze(): Promise<{ compat: { schema: number }; frameworks: { detected: unknown[] } }>;
        plan(): Promise<{ selectedRecipes: unknown[]; conflicts: { hasConflicts: boolean } }>;
        migrate(opts?: { dryRun?: boolean }): Promise<{ totalEdits: number }>;
        diagnose(): Promise<{ risk: { level: string } }>;
      };
    };

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-dist-api-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'api-svc', version: '1.0.0', engines: { node: '>=18' } }));
    writeFileSync(path.join(dir, 'src', 'index.js'), "const util = require('util');\nmodule.exports = (x) => util.isArray(x);\n");

    try {
      const stages: string[] = [];
      const engine = apiMod.createMigrationEngine({ projectPath: dir, sourceNodeVersion: 18, targetNodeVersion: 24 });
      engine.on('stage:start', (p) => stages.push(`start:${p.stage}`));
      engine.on('stage:end', (p) => stages.push(`end:${p.stage}`));

      const analysis = await engine.analyze();
      expect(analysis.compat.schema).toBe(1);

      const plan = await engine.plan();
      expect(plan.conflicts.hasConflicts).toBe(false);
      expect(plan.selectedRecipes.length).toBeGreaterThan(0);

      const dryRun = await engine.migrate({ dryRun: true });
      expect(dryRun.totalEdits).toBe(1);

      const diag = await engine.diagnose();
      expect(diag.risk.level).toBeTruthy();
      expect(stages).toEqual(expect.arrayContaining(['start:analyze', 'end:analyze', 'start:plan', 'end:migrate', 'end:diagnose']));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('loadProjectConfig validates .nexusrc.json and rejects unknown keys', async () => {
    const cfgMod = (await import(pathToFileURL(path.resolve('dist/enterprise/project-config.js')).href)) as {
      loadProjectConfig: (dir: string) => { file: string | null; config: { targetMajor: number; bankingProfile: boolean } };
    };

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-cfg-'));
    try {
      writeFileSync(path.join(dir, '.nexusrc.json'), JSON.stringify({ sourceMajor: 18, targetMajor: 24, bankingProfile: true }));
      const loaded = cfgMod.loadProjectConfig(dir);
      expect(loaded.file).toContain('.nexusrc.json');
      expect(loaded.config.bankingProfile).toBe(true);

      writeFileSync(path.join(dir, '.nexusrc.json'), JSON.stringify({ unknownDangerousKey: true }));
      expect(() => cfgMod.loadProjectConfig(dir)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('PluginManager enforces allowlist, engine semver, explicit enable/disable, and CLI nexus plugins', async () => {
    const { PluginManager } = (await import(pathToFileURL(path.resolve('dist/plugins/manager.js')).href)) as {
      PluginManager: new (dir: string, opts?: { engineVersion?: string; allowlist?: string[] }) => {
        register(m: unknown): { enabled: boolean; manifest: { id: string } };
        enable(id: string): { enabled: boolean };
        disable(id: string): { enabled: boolean };
        remove(id: string): boolean;
        list(): Array<{ enabled: boolean; manifest: { id: string } }>;
      };
    };

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-plug-'));
    const manifestPath = path.join(dir, 'plugin.json');
    const validManifest = {
      id: 'bank.custom-recipe',
      name: 'Bank Custom Recipe',
      version: '1.0.0',
      description: 'Internal bank compatibility check',
      author: 'Platform Team',
      category: 'recipe',
      supportedEngineRange: '>=0.1.0',
      supportedNodeMajors: [18, 20, 22, 24],
      entry: './dist/index.js',
    };
    writeFileSync(manifestPath, JSON.stringify(validManifest, null, 2));

    try {
      const restricted = new PluginManager(dir, { allowlist: ['only.approved'] });
      expect(() => restricted.register(validManifest)).toThrow(/allowlist/i);

      const incompatible = new PluginManager(dir, { engineVersion: '0.0.1' });
      expect(() => incompatible.register({ ...validManifest, supportedEngineRange: '>=99.0.0' })).toThrow(/engine/i);

      // CLI workflow: register -> list -> enable -> disable -> remove
      execFileSync(process.execPath, [CLI_PATH, 'plugins', 'register', manifestPath, '--dir', dir, '--json'], { encoding: 'utf8' });
      const listed1 = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'plugins', 'list', dir, '--json'], { encoding: 'utf8' }));
      expect(listed1.plugins[0].enabled).toBe(false);

      execFileSync(process.execPath, [CLI_PATH, 'plugins', 'enable', 'bank.custom-recipe', '--dir', dir, '--json'], { encoding: 'utf8' });
      const listed2 = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'plugins', 'list', dir, '--json'], { encoding: 'utf8' }));
      expect(listed2.plugins[0].enabled).toBe(true);

      execFileSync(process.execPath, [CLI_PATH, 'plugins', 'disable', 'bank.custom-recipe', '--dir', dir, '--json'], { encoding: 'utf8' });
      execFileSync(process.execPath, [CLI_PATH, 'plugins', 'remove', 'bank.custom-recipe', '--dir', dir, '--json'], { encoding: 'utf8' });
      const listed3 = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'plugins', 'list', dir, '--json'], { encoding: 'utf8' }));
      expect(listed3.plugins).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
