import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';
import { evaluateMigrationRisk, evaluateQualityGates } from '../src/enterprise/risk-gates.js';
import { assessDeploymentReadiness } from '../src/enterprise/deployment.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 6 Enterprise Hardening: Rollback, Risk, Quality Gates & Deployment', () => {
  it('createRollbackManifest + executeRollback supports selective rollback and refuses post-migration developer edits', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nx-ent-rb-'));
    const projectDir = path.join(root, 'svc');
    const outDir = path.join(root, 'evidence');
    mkdirSync(path.join(projectDir, 'src'), { recursive: true });

    const beforeA = Buffer.from('const a = 1;\n');
    const afterA = Buffer.from('const a = 2;\n');
    const beforeB = Buffer.from('const b = 1;\n');
    const afterB = Buffer.from('const b = 2;\n');

    writeFileSync(path.join(projectDir, 'src', 'a.js'), afterA);
    writeFileSync(path.join(projectDir, 'src', 'b.js'), afterB);

    try {
      const { manifestPath } = createRollbackManifest(
        'mig-001',
        projectDir,
        [
          { rel: 'src/a.js', before: beforeA, after: afterA },
          { rel: 'src/b.js', before: beforeB, after: afterB },
        ],
        outDir,
      );

      // Simulate developer editing src/b.js after migration
      writeFileSync(path.join(projectDir, 'src', 'b.js'), 'const b = 999; // manual edit\n');

      // Selective rollback of src/a.js succeeds
      const sel = executeRollback(manifestPath, { files: ['src/a.js'], projectDir });
      expect(sel.restored).toEqual(['src/a.js']);
      expect(readFileSync(path.join(projectDir, 'src', 'a.js'), 'utf8')).toBe('const a = 1;\n');

      // Full rollback skips developer-modified src/b.js without --force
      const full = executeRollback(manifestPath, { projectDir });
      expect(full.skippedDeveloperModified).toEqual(['src/b.js']);
      expect(readFileSync(path.join(projectDir, 'src', 'b.js'), 'utf8')).toContain('999');

      // --force overwrites src/b.js when explicitly requested
      const forced = executeRollback(manifestPath, { files: ['src/b.js'], force: true, projectDir });
      expect(forced.restored).toEqual(['src/b.js']);
      expect(readFileSync(path.join(projectDir, 'src', 'b.js'), 'utf8')).toBe('const b = 1;\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('executeRollback refuses symlinks and path traversal', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nx-ent-sec-'));
    const projectDir = path.join(root, 'svc');
    const outDir = path.join(root, 'evidence');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(path.join(root, 'outside.txt'), 'secret');
    symlinkSync(path.join(root, 'outside.txt'), path.join(projectDir, 'link.js'));

    try {
      const { manifestPath } = createRollbackManifest(
        'mig-sec',
        projectDir,
        [
          { rel: 'link.js', before: Buffer.from('a'), after: Buffer.from('b') },
          { rel: '../outside.txt', before: Buffer.from('a'), after: Buffer.from('b') },
        ],
        outDir,
      );
      const res = executeRollback(manifestPath, { projectDir });
      expect(res.restored).toEqual([]);
      expect(res.errors).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('executeRollback restores a file deleted post-migration (REL-01) and blocks symlinked dir escape (REL-02)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nx-ent-del-'));
    const projectDir = path.join(root, 'svc');
    const outsideDir = path.join(root, 'outside-dir');
    const outDir = path.join(root, 'evidence');
    mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    symlinkSync(outsideDir, path.join(projectDir, 'escape-dir'));

    try {
      const target = path.join(projectDir, 'src', 'deleted.js');
      writeFileSync(target, 'after');
      const { manifestPath } = createRollbackManifest(
        'mig-del',
        projectDir,
        [
          { rel: 'src/deleted.js', before: Buffer.from('before-content'), after: Buffer.from('after') },
          { rel: 'escape-dir/pwn.js', before: Buffer.from('x'), after: Buffer.from('y') },
        ],
        outDir,
      );
      rmSync(target);
      const res = executeRollback(manifestPath, { projectDir });
      expect(res.restored).toEqual(['src/deleted.js']);
      expect(readFileSync(target, 'utf8')).toBe('before-content');
      expect(res.errors.some((e) => e.file === 'escape-dir/pwn.js')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('evaluateMigrationRisk and evaluateQualityGates enforce policies and audited waivers', () => {
    const low = evaluateMigrationRisk({
      criticalFindings: 0, highFindings: 0, changedFiles: 2, v8AbiNativeModules: 0, bankingDomainsCount: 0, peerConflicts: 0,
    });
    expect(low.level).toBe('Low');
    expect(low.requiresApproval).toBe(false);

    const crit = evaluateMigrationRisk({
      criticalFindings: 1, highFindings: 2, changedFiles: 5, v8AbiNativeModules: 1, bankingDomainsCount: 2, peerConflicts: 1,
    });
    expect(crit.level).toBe('Critical');
    expect(crit.requiresApproval).toBe(true);

    const failGate = evaluateQualityGates({ criticalFindings: 1, peerConflicts: 0, unapprovedBankingDomains: 1 });
    expect(failGate.passed).toBe(false);

    const waived = evaluateQualityGates(
      { criticalFindings: 1, peerConflicts: 0, unapprovedBankingDomains: 1 },
      [
        { gate: 'no-critical-compat', reason: 'Tracked in JIRA-101' },
        { gate: 'banking-approvals', reason: 'Approved by Domain Owner' },
      ],
    );
    expect(waived.passed).toBe(true);
    expect(waived.gates.filter((g) => g.status === 'waived')).toHaveLength(2);
  });

  it('assessDeploymentReadiness detects Docker, PM2, and CI surfaces and emits staged rollout plan', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-ent-dep-'));
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dep-svc', version: '1.0.0', engines: { node: '>=18' } }));
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:18-alpine\n');
    writeFileSync(path.join(dir, 'ecosystem.config.js'), "module.exports = { apps: [{ name: 'api', script: 'dist/index.js' }] };\n");

    try {
      const rep = await assessDeploymentReadiness(dir, 24);
      expect(rep.surfaces.some((s) => s.kind === 'container')).toBe(true);
      expect(rep.surfaces.some((s) => s.kind === 'process-manager')).toBe(true);
      expect(rep.ec2VmChecklist.length).toBeGreaterThan(0);
      expect(rep.containerChecklist.length).toBeGreaterThan(0);
      expect(rep.stagedRolloutPlan).toHaveLength(6);

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'deploy-check', dir, '--to', '24', '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).targetMajor).toBe(24);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
