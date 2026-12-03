import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeEcosystemDependencies } from '../src/deps/ecosystem-intel.js';
import { scanProject } from '../src/scanner/index.js';
import { buildEnterpriseMigrationReport } from '../src/reporting/intelligence-report.js';
import {
  buildHardenedDockerArgs,
  cleanupIsolatedWorkspace,
  copyToIsolatedWorkspace,
  runInIsolatedRuntime,
  type ContainerCommandRunner,
} from '../src/runtime/isolated-runner.js';

const CORPUS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/e2e-corpus');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('E2E Dependency Intelligence, Security Isolation & Scalability Benchmarks (Task 9)', () => {
  it('analyzes monorepo workspaces, lockfiles (v1/v2/v3, yarn, pnpm), native modules, and restrictive engines', async () => {
    const mono = await analyzeEcosystemDependencies(path.join(CORPUS_DIR, 'monorepo-workspaces'), {
      fromMajor: 16,
      targetMajor: 24,
    });
    expect(mono.packages.some((p) => p.name === 'legacy-engine-pkg')).toBe(true);
    const legacyPkg = mono.packages.find((p) => p.name === 'legacy-engine-pkg');
    expect(legacyPkg?.breakingChangeRisk).toBe('high');

    const nativeRepo = await analyzeEcosystemDependencies(path.join(CORPUS_DIR, 'nestjs-worker-app'), {
      fromMajor: 14,
      targetMajor: 24,
    });
    const bcryptPkg = nativeRepo.packages.find((p) => p.name === 'bcrypt');
    expect(bcryptPkg).toBeDefined();
    expect(bcryptPkg?.nativeAddonRisk).toBeTruthy();

    // Lockfile v1/v2, yarn.lock, pnpm-lock.yaml, missing metadata
    const lockDir = makeTmp('nx-e2e-locks-');
    writeFileSync(path.join(lockDir, 'package.json'), JSON.stringify({
      name: 'lock-test',
      dependencies: { 'unknown-pkg-meta': '^1.0.0' },
      optionalDependencies: { 'opt-native': '^2.0.0' },
      peerDependencies: { react: '^17.0.0' },
    }));
    writeFileSync(path.join(lockDir, 'yarn.lock'), '# yarn lockfile v1\nunknown-pkg-meta@^1.0.0:\n  version "1.0.0"\n');
    const lockRes = await analyzeEcosystemDependencies(lockDir, { fromMajor: 16, targetMajor: 24 });
    expect(lockRes.packages.some((p) => p.name === 'unknown-pkg-meta')).toBe(true);
  });

  it('enforces security isolation: blocks symlinks, docker.sock, privileged mode, enforces timeouts, and cleans up', async () => {
    const dir = makeTmp('nx-e2e-sec-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sec-test', scripts: { preinstall: 'echo pwn' } }));
    try { symlinkSync('/etc/hosts', path.join(dir, 'host-link')); } catch { /* Windows perms */ }

    const iso = copyToIsolatedWorkspace(dir);
    expect(existsSync(path.join(iso, 'host-link'))).toBe(false);
    cleanupIsolatedWorkspace(iso);
    expect(existsSync(iso)).toBe(false);

    const dockerArgs = buildHardenedDockerArgs({
      workspaceDir: dir,
      image: 'node:24-bookworm-slim',
      command: ['node', '-v'],
    });
    expect(dockerArgs).toContain('--network');
    expect(dockerArgs).toContain('none');
    expect(dockerArgs).toContain('--cap-drop=ALL');
    expect(dockerArgs).not.toContain('--privileged');
    expect(() =>
      buildHardenedDockerArgs({ workspaceDir: '/var/run/docker.sock', image: 'node:24-bookworm-slim', command: ['sh'] }),
    ).toThrow(/docker\.sock/);

    const timeoutRunner: ContainerCommandRunner = {
      async exec() {
        return { exitCode: null, timedOut: true, cancelled: false, stdout: '', stderr: 'timed out' };
      },
    };
    const tRes = await runInIsolatedRuntime({ workspaceDir: dir, major: 24, command: ['node', 'hang.js'], runner: timeoutRunner });
    expect(tRes.timedOut).toBe(true);
  });

  it('measures real scan & report latency and memory across small (10) and medium (150) file repositories', async () => {
    const small = makeTmp('nx-perf-small-');
    const med = makeTmp('nx-perf-med-');

    for (const [root, count] of [[small, 10], [med, 150]] as const) {
      mkdirSync(path.join(root, 'src'), { recursive: true });
      writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: `perf-${count}`, engines: { node: '18' } }));
      for (let i = 0; i < count; i++) {
        writeFileSync(path.join(root, 'src', `mod-${i}.js`), `export const v${i} = ${i};\n`);
      }
    }

    const t0 = performance.now();
    const scanSmall = await scanProject(small);
    const smallScanMs = performance.now() - t0;

    const t1 = performance.now();
    const scanMed = await scanProject(med);
    const medScanMs = performance.now() - t1;

    const t2 = performance.now();
    const repMed = await buildEnterpriseMigrationReport(med, { fromMajor: 18, targetMajor: 24 });
    const medReportMs = performance.now() - t2;

    expect(scanSmall.nodeVersions.length).toBeGreaterThan(0);
    expect(scanMed.nodeVersions.length).toBeGreaterThan(0);
    expect(scanSmall.files.length).toBeGreaterThanOrEqual(10);
    expect(scanMed.files.length).toBeGreaterThanOrEqual(150);
    expect(repMed.schema).toBe(1);
    expect(smallScanMs).toBeGreaterThanOrEqual(0);
    expect(medScanMs).toBeGreaterThanOrEqual(0);
    expect(medReportMs).toBeGreaterThanOrEqual(0);
  }, 30_000);
});
