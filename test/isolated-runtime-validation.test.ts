import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  buildHardenedDockerArgs,
  copyToIsolatedWorkspace,
  resolveRuntimeImage,
  runInIsolatedRuntime,
  SUPPORTED_VALIDATION_MAJORS,
  type ContainerCommandRunner,
} from '../src/runtime/isolated-runner.js';
import { runIsolatedValidationPipeline } from '../src/runtime/validation-orchestrator.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Isolated Runtime & 15-Stage Validation Engine (Task 7)', () => {
  it('resolves all 6 supported Node.js runtime images (14..24) and marks 14/16 as EOL legacy-test-only', () => {
    for (const major of SUPPORTED_VALIDATION_MAJORS) {
      const spec = resolveRuntimeImage(major);
      expect(spec.major).toBe(major);
      expect(spec.image).toContain(`node:${major}-`);
      expect(spec.eolLegacyTestOnly).toBe(major === 14 || major === 16);
    }
    expect(() => resolveRuntimeImage(12)).toThrow(/Unsupported/);
  });

  it('enforces non-root, cap-drop=ALL, network=none, no docker.sock, and no privileged flags in Docker args', () => {
    const args = buildHardenedDockerArgs({
      workspaceDir: '/tmp/work',
      image: 'node:24-bookworm-slim',
      command: ['npm', 'test'],
    });
    expect(args).toContain('--cap-drop=ALL');
    expect(args).toContain('65534:65534');
    expect(args).toContain('--security-opt=no-new-privileges:true');
    expect(args).toContain('none');
    expect(args).not.toContain('--privileged');
    expect(args.join(' ')).not.toContain('docker.sock');
    expect(() => buildHardenedDockerArgs({ workspaceDir: '/var/run/docker.sock', image: 'node:24-bookworm-slim', command: ['sh'] })).toThrow(/docker\.sock/);
  });

  it('copies workspace safely (skipping symlinks) and redacts secrets from captured logs', async () => {
    const dir = makeTmp('nx-iso-copy-');
    writeFileSync(path.join(dir, 'package.json'), '{"name":"safe"}');
    try { symlinkSync('/etc/passwd', path.join(dir, 'evil-link')); } catch { /* Windows perms */ }
    const copy = copyToIsolatedWorkspace(dir);
    temps.push(copy);
    expect(existsSync(path.join(copy, 'package.json'))).toBe(true);
    expect(existsSync(path.join(copy, 'evil-link'))).toBe(false);

    const prevToken = process.env.NEXUS_TEST_SECRET_TOKEN;
    process.env.NEXUS_TEST_SECRET_TOKEN = 'SUPER_SECRET_VALUE_98765';
    try {
      const mockRunner: ContainerCommandRunner = {
        async exec() {
          return { exitCode: 1, timedOut: false, cancelled: false, stdout: 'tok=SUPER_SECRET_VALUE_98765', stderr: 'err=SUPER_SECRET_VALUE_98765' };
        },
      };
      const res = await runInIsolatedRuntime({ workspaceDir: copy, major: 24, command: ['node', '-v'], runner: mockRunner });
      expect(res.stdout).not.toContain('SUPER_SECRET_VALUE_98765');
      expect(res.stderr).not.toContain('SUPER_SECRET_VALUE_98765');
    } finally {
      if (prevToken === undefined) delete process.env.NEXUS_TEST_SECRET_TOKEN;
      else process.env.NEXUS_TEST_SECRET_TOKEN = prevToken;
    }
  });

  it('runs 15-stage pipeline, distinguishes pre-existing-failure vs migration-regression, handles timeouts, and cleans up', async () => {
    const dir = makeTmp('nx-pipe15-');
    const rbDir = makeTmp('nx-pipe15-rb-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'pipe15-app',
      scripts: { build: 'tsc', test: 'vitest run' },
    }));
    writeFileSync(path.join(dir, 'server.js'), 'console.log("started");\n');

    // Source (Node 18) passes build + tests; Target (Node 24) passes build, fails tests -> migration-regression!
    const sourceRunner: ContainerCommandRunner = {
      async exec() { return { exitCode: 0, timedOut: false, cancelled: false, stdout: 'ok', stderr: '' }; },
    };
    const targetRunner: ContainerCommandRunner = {
      async exec(_bin, args) {
        if (args.includes('test')) return { exitCode: 1, timedOut: false, cancelled: false, stdout: '', stderr: 'test failed on 24' };
        return { exitCode: 0, timedOut: false, cancelled: false, stdout: 'ok', stderr: '' };
      },
    };

    const report = await runIsolatedValidationPipeline(dir, {
      fromMajor: 18,
      targetMajor: 24,
      provider: 'docker',
      runner: targetRunner,
      sourceRunner,
      entryFile: 'server.js',
      rollbackOutDir: rbDir,
    });

    expect(report.stages).toHaveLength(15);
    expect(report.overallOutcome).toBe('failed');
    expect(report.rollbackManifestPath).toBeTruthy();
    const testCmp = report.baselineComparison.find((c) => c.area === 'unit-tests');
    expect(testCmp?.delta).toBe('migration-regression');
    const buildCmp = report.baselineComparison.find((c) => c.area === 'build');
    expect(buildCmp?.delta).toBe('same-pass');

    // Timeout classification
    const timeoutRunner: ContainerCommandRunner = {
      async exec() { return { exitCode: null, timedOut: true, cancelled: false, stdout: '', stderr: 'timeout' }; },
    };
    const timed = await runIsolatedValidationPipeline(dir, {
      fromMajor: 18,
      targetMajor: 24,
      runner: timeoutRunner,
    });
    expect(timed.overallOutcome).toBe('timed-out');
  });
});
