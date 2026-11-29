import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MigrationEngine } from '../src/api/index.js';
import { planDependencyUpgrade } from '../src/deps/planner.js';
import { verifyRuntimeExecution } from '../src/runtime/verifier.js';
import { compareRuntimeBaselines } from '../src/runtime/regression.js';

function gitInitCommit(dir: string): void {
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A']);
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init']);
}

describe('Phase 5 Integration & Regression Suite', () => {
  it('supports ESM import and CJS require() via package.json exports', async () => {
    const pkgRoot = path.resolve(import.meta.dirname, '..');
    const req = createRequire(import.meta.url);
    const cjsMod = req(pkgRoot) as { MigrationEngine: typeof MigrationEngine; createMigrationEngine: unknown };
    expect(typeof cjsMod.MigrationEngine).toBe('function');
    expect(typeof cjsMod.createMigrationEngine).toBe('function');
  });

  it('supports Node 18->20, 18->22, 18->24, 20->24, 22->24 dry-run, write, and double-run idempotency', async () => {
    const paths: Array<[number, number]> = [
      [18, 20],
      [18, 22],
      [18, 24],
      [20, 24],
      [22, 24],
    ];
    for (const [from, to] of paths) {
      const root = mkdtempSync(path.join(os.tmpdir(), `nx-p5-${from}-${to}-`));
      try {
        mkdirSync(path.join(root, 'src'), { recursive: true });
        writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: `svc-${from}-${to}`, version: '1.0.0', engines: { node: `>=${from}` } }, null, 2));
        const original = "const buf = new Buffer('abc');\nmodule.exports = () => buf;\n";
        writeFileSync(path.join(root, 'src', 'index.js'), original);
        gitInitCommit(root);

        const engine = new MigrationEngine({ from, to });
        const dry = await engine.migrate(root, { dryRun: true });
        expect(dry.mode).toBe('dry-run');
        expect(readFileSync(path.join(root, 'src', 'index.js'), 'utf8')).toBe(original);

        const first = await engine.migrate(root, { dryRun: false });
        expect(first.mode).toBe('write');
        expect(first.totalEdits).toBeGreaterThan(0);
        expect(readFileSync(path.join(root, 'src', 'index.js'), 'utf8')).toContain("Buffer.from('abc')");

        const second = await engine.migrate(root, { dryRun: true });
        expect(second.totalEdits).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it('supports .mjs config loading in MigrationEngine and Yarn/pnpm + Koa framework linking', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'nx-p5-yarn-'));
    try {
      mkdirSync(path.join(root, 'src'), { recursive: true });
      writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'yarn-koa-svc', version: '1.0.0', dependencies: { koa: '^2.15.0' } }, null, 2),
      );
      writeFileSync(
        path.join(root, 'yarn.lock'),
        '# yarn lockfile v1\n\nkoa@^2.15.0:\n  version "2.15.3"\n  resolved "https://registry.yarnpkg.com/koa/-/koa-2.15.3.tgz"\n',
      );
      writeFileSync(path.join(root, 'nexus.config.mjs'), 'export default { schema: 1, sourceMajor: 16, targetMajor: 24, typeAware: false };\n');
      writeFileSync(path.join(root, 'src', 'index.js'), 'export const ok = true;\n');

      const engine = new MigrationEngine();
      const analysis = await engine.analyze(root);
      const koa = analysis.frameworks.detected.find((f) => f.packageName === 'koa');
      expect(koa?.linkedRecipes).toContain('nexus.koa-next-upgrade');
      expect(analysis.graph.packageManager).toBe('yarn');

      const depPlan = await planDependencyUpgrade(root, { fromMajor: 16, toMajor: 24 });
      expect(depPlan.graphSummary.totalPackages).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('verifyRuntimeExecution collects target nodeVersion and supports multi-sample comparison', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'nx-p5-rt-'));
    try {
      const entry = path.join(root, 'app.mjs');
      writeFileSync(entry, 'setTimeout(() => process.exit(0), 20);\n');
      const base = await verifyRuntimeExecution({ entryFile: entry, timeoutMs: 3000, samples: 2 });
      const target = await verifyRuntimeExecution({ entryFile: entry, timeoutMs: 3000, samples: 2 });
      expect(base.status).toBe('passed');
      expect(base.metrics.nodeVersion).toBe(process.version);
      expect(base.metrics.sampleCount).toBe(2);
      const cmp = compareRuntimeBaselines(base.metrics, target.metrics);
      expect(cmp.overallStatus).not.toBe('inconclusive');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('npx / CLI --help works cleanly after build', () => {
    const cliPath = path.resolve(import.meta.dirname, '..', 'dist', 'cli', 'index.js');
    expect(existsSync(cliPath)).toBe(true);
    const res = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('NEXUS Code Modernization CLI');
  });
});
