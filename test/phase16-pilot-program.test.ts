import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMigrationEngine, MigrationEngine } from '../src/api/index.js';
import { startNexusServer } from '../src/api/server.js';
import { detectInDir } from '../src/detect/index.js';
import { scanProject } from '../src/scanner/index.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
// @ts-ignore MV3 extension JS module
import { NexusExtensionApiClient } from '../browser-extension/api-client.js';

const PILOT_ROOT = path.resolve(process.cwd(), 'fixtures', 'pilot');

function initCleanGitRepo(dir: string): string {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'pilot@nexus.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'NEXUS Pilot'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'pilot-baseline'], { cwd: dir, stdio: 'ignore' });
  return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

describe('Phase 16: Real-World Pilot Program End-to-End Execution & Recovery', () => {
  const temps: string[] = [];
  const makeTmp = (prefix = 'nexus-pilot-'): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), prefix));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const profiles = [
    { id: 'profile-a-express-cjs', from: 18, to: 22, expectRewrite: true, expectTestPassAuto: true },
    { id: 'profile-b-ts-esm-fastify', from: 18, to: 24, expectRewrite: false, expectTestPassAuto: true },
    { id: 'profile-c-enterprise-micro', from: 18, to: 24, expectRewrite: true, expectTestPassAuto: true },
    { id: 'profile-d-monorepo', from: 18, to: 24, expectRewrite: true, expectTestPassAuto: true },
    { id: 'profile-e-legacy-node16', from: 16, to: 24, expectRewrite: false, expectTestPassAuto: false },
    { id: 'profile-f-koa-diverse', from: 18, to: 24, expectRewrite: true, expectTestPassAuto: true },
  ];

  it('executes scan, detect, dry-run, SAFE write, test validation, idempotency, and SHA-256 rollback across all 6 pilot profiles', async () => {
    for (const p of profiles) {
      const workDir = makeTmp(`pilot-${p.id}-`);
      const outDir = makeTmp(`pilot-rb-${p.id}-`);
      cpSync(path.join(PILOT_ROOT, p.id), workDir, { recursive: true });
      const startSha = initCleanGitRepo(workDir);
      expect(startSha.length).toBeGreaterThanOrEqual(7);

      const scan = await scanProject(workDir);
      expect(scan.files.length).toBeGreaterThanOrEqual(1);

      const det = await detectInDir(workDir);
      expect(det.filesScanned).toBeGreaterThanOrEqual(1);

      const engine = createMigrationEngine({ projectPath: workDir, sourceNodeVersion: p.from, targetNodeVersion: p.to });

      // Dry-run first
      const dry = await engine.migrate({ dryRun: true, typeAware: true });
      expect(dry.mode).toBe('dry-run');

      // Snapshot target files before --write
      const relFiles = [...new Set(dry.sites.filter((s) => s.confidence === 'SAFE').map((s) => s.file))];
      const beforeMap = new Map<string, Buffer>(
        relFiles.map((rel) => [rel, readFileSync(path.join(workDir, rel))]),
      );

      // Apply SAFE writes
      const applied = await engine.migrate({ dryRun: false, typeAware: true });
      expect(applied.mode).toBe('write');
      if (p.expectRewrite) {
        expect(applied.confidenceCounts.SAFE, `${p.id}: ${JSON.stringify(applied.sites)}`).toBeGreaterThanOrEqual(1);
      }

      // Build rollback manifest from before/after buffers
      const changes = relFiles.map((rel) => ({
        rel,
        before: beforeMap.get(rel)!,
        after: readFileSync(path.join(workDir, rel)),
      }));
      const rbBundle = changes.length > 0 ? createRollbackManifest(`rb-${p.id}`, workDir, changes, outDir) : null;

      // Verify project's own test suite after SAFE migration
      const nodeMajor = Number(process.versions.node.split('.')[0]);
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const npmOpts = { cwd: workDir, stdio: 'pipe' as const, shell: process.platform === 'win32' };
      if (p.expectTestPassAuto || nodeMajor < 24) {
        execFileSync(npmCmd, ['test'], npmOpts);
      } else {
        // Profile E (legacy Node 16) retains util.isError (manual-review site removed in Node 24)
        expect(() => execFileSync(npmCmd, ['test'], npmOpts)).toThrow();
      }

      // Idempotency: re-running dry-run produces 0 new SAFE sites
      const rerun = await engine.migrate({ dryRun: true, typeAware: true });
      expect(rerun.confidenceCounts.SAFE).toBe(0);

      // Rollback restores byte-for-byte original contents
      if (rbBundle) {
        const rb = executeRollback(rbBundle.manifestPath, { projectDir: workDir });
        expect(rb.restored.length).toBe(changes.length);
        for (const [rel, orig] of beforeMap) {
          expect(readFileSync(path.join(workDir, rel)).equals(orig)).toBe(true);
        }
      }
    }
  }, 60_000);

  it('verifies cross-interface consistency across MigrationEngine SDK, HTTP Control-Plane, Web Dashboard, and Browser Extension client', async () => {
    const workDir = makeTmp('pilot-cross-iface-');
    cpSync(path.join(PILOT_ROOT, 'profile-a-express-cjs'), workDir, { recursive: true });
    initCleanGitRepo(workDir);

    const engine = new MigrationEngine({ from: '18', to: '22' });
    const sdkAnalysis = await engine.analyze(workDir);
    const sdkPreview = await engine.preview(workDir);
    expect(sdkAnalysis.compat.findings.length).toBeGreaterThanOrEqual(1);
    expect(sdkPreview.filesThatWillChange.length).toBeGreaterThanOrEqual(1);

    const det = await detectInDir(workDir);
    const secret = 'pilot-cross-interface-secret-123';
    const handle = await startNexusServer({ port: 0, authSecret: secret, allowedRoots: [workDir] });
    try {
      const token = issueAuthToken('pilot-dev@nexus.local', 'platform-admin', secret, 120);
      const httpDetect = await fetch(`${handle.url}/api/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dir: workDir }),
      });
      expect(httpDetect.status).toBe(200);
      const httpJson = (await httpDetect.json()) as { findings: unknown[] };
      expect(httpJson.findings.length).toBe(det.findings.length);

      const dashRes = await fetch(`${handle.url}/`);
      expect(dashRes.status).toBe(200);
      expect(await dashRes.text()).toContain('NEXUS Control Plane Dashboard');

      const ext = new NexusExtensionApiClient({ serverUrl: handle.url, token, orgId: 'pilot-org' });
      const health = await ext.checkHealth();
      expect(health.ok).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('verifies failure recovery: preserves dirty git user edits and handles malformed manifests cleanly', async () => {
    const workDir = makeTmp('pilot-recovery-');
    cpSync(path.join(PILOT_ROOT, 'profile-a-express-cjs'), workDir, { recursive: true });
    initCleanGitRepo(workDir);

    // Simulate uncommitted user work
    const userFile = path.join(workDir, 'src', 'user-wip.js');
    writeFileSync(userFile, 'export const wip = true;\n', 'utf8');

    const engine = createMigrationEngine({ projectPath: workDir, sourceNodeVersion: 18, targetNodeVersion: 22 });
    await expect(engine.migrate({ dryRun: false, typeAware: true })).rejects.toThrow(/clean|untracked|dirty|git/i);
    expect(existsSync(userFile)).toBe(true);
    expect(readFileSync(userFile, 'utf8')).toBe('export const wip = true;\n');

    // Malformed package.json handling
    const badDir = makeTmp('pilot-bad-pkg-');
    writeFileSync(path.join(badDir, 'package.json'), '{ invalid-json', 'utf8');
    const scanBad = await scanProject(badDir);
    expect(scanBad.fileStatus.some((f) => f.status === 'error')).toBe(true);
  });
});
