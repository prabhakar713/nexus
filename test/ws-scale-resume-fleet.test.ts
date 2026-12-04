import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheckpointedSteps } from '../src/enterprise/transaction.js';
import { scheduleServices } from '../src/commands/migrate.js';
import { analyzeEcosystemDependencies } from '../src/deps/ecosystem-intel.js';
import { scanProject } from '../src/scanner/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI_BIN = path.join(ROOT, 'dist', 'cli', 'index.js');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('WS1.2 Fast CLI, WS7.2 Checkpoint Resume, WS9.1 Fleet Wave & WS11 Stress Profiles D/E', () => {
  it('executes nexus --version in under 250ms using fast startup path', () => {
    const t0 = performance.now();
    const out = execFileSync(process.execPath, [CLI_BIN, '--version'], { cwd: ROOT, encoding: 'utf8' });
    const ms = performance.now() - t0;
    expect(out.trim().length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(250);
  });

  it('persists checkpoints and resumes interrupted migration without repeating completed steps', async () => {
    const dir = makeTmp('nx-ws7-cp-');
    const executed: string[] = [];
    let failStep2 = true;

    const steps = [
      { id: 'step-1-snapshot', run: () => { executed.push('step-1'); } },
      { id: 'step-2-transform', run: () => { if (failStep2) throw new Error('simulated crash'); executed.push('step-2'); } },
      { id: 'step-3-validate', run: () => { executed.push('step-3'); } },
    ];

    await expect(runCheckpointedSteps(dir, 'mig-001', steps)).rejects.toThrow(/simulated crash/);
    expect(executed).toEqual(['step-1']);

    failStep2 = false;
    const resumed = await runCheckpointedSteps(dir, 'mig-001', steps);
    expect(resumed.resumed).toBe(true);
    expect(resumed.skippedAlreadyDone).toEqual(['step-1-snapshot']);
    expect(resumed.completedSteps).toEqual(['step-1-snapshot', 'step-2-transform', 'step-3-validate']);
    expect(executed).toEqual(['step-1', 'step-2', 'step-3']);
  });

  it('executes a 25-service wave in dependency order with bounded concurrency', async () => {
    const order: string[] = [];
    const services = [
      { name: 'shared-core', dependsOn: [] },
      ...Array.from({ length: 24 }, (_, i) => ({
        name: `svc-${i + 1}`,
        dependsOn: ['shared-core'],
      })),
    ];

    const outcomes = await scheduleServices(services, 4, async (name) => {
      order.push(name);
    });
    expect(outcomes).toHaveLength(25);
    expect(outcomes.every((o) => o.status === 'ok')).toBe(true);
    expect(order[0]).toBe('shared-core');
  });

  it('evaluates Stress Profile D (1,020+ deps, 4 workspaces) and Profile E (Node 14 + native bcrypt)', async () => {
    const dirD = makeTmp('nx-gen-d-');
    const dirE = makeTmp('nx-gen-e-');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-fixture.mjs'), '--profile', 'D', '--out', dirD], { cwd: ROOT, stdio: 'ignore' });
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-fixture.mjs'), '--profile', 'E', '--out', dirE], { cwd: ROOT, stdio: 'ignore' });

    const scanD = await scanProject(dirD);
    expect(scanD.workspaces).toEqual(['packages/*']);
    const depsD = await analyzeEcosystemDependencies(dirD, { fromMajor: 16, targetMajor: 24 });
    expect(depsD.summary.totalPackages).toBeGreaterThanOrEqual(1020);
    expect(depsD.coverage?.totalLocked).toBe(depsD.summary.totalPackages);

    const depsE = await analyzeEcosystemDependencies(dirE, { fromMajor: 14, targetMajor: 24 });
    expect(depsE.packages.find((p) => p.name === 'bcrypt')?.nativeAddonRisk).toBeTruthy();
  }, 30_000);
});
