import { describe, expect, it } from 'vitest';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanProject } from '../src/scanner/index.js';
import { readLockfile } from '../src/core/lockfile.js';
import { realProbe } from '../src/core/probe.js';
import { runDoctorV2 } from '../src/commands/doctor-v2.js';
import { realProject } from '../src/upgrade/default-ports.js';
import type { DoctorReport } from '../src/commands/doctor.js';

const SENTINEL = 'OUTSIDE_SENTINEL_SEC010_DO_NOT_LEAK';

function scratch(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function outsideFile(): string {
  const file = path.join(scratch('nx-out-'), 'secret.txt');
  writeFileSync(file, `${SENTINEL}\nv9.9.9\n{"name":"${SENTINEL}","engines":{"node":"9.9.9"},"lockfileVersion":3,"packages":{}}\nregistry=${SENTINEL}\n`);
  return file;
}

const base = (): DoctorReport => ({ ok: true, checks: [] });

describe('config files are not read through a symbolic link (SEC-010)', () => {
  it.skipIf(process.platform === 'win32')('a real package.json is still read', () => {
    const root = scratch('nx-svc-');
    const pkg = path.join(root, 'package.json');
    writeFileSync(pkg, JSON.stringify({ name: 'svc', engines: { node: '18' } }));
    expect(realProject.exists(pkg)).toBe(true);
    expect(realProject.readText(pkg)).toContain('"name":"svc"');
    expect(realProbe().readText(pkg)).toContain('"name":"svc"');
  });

  it.skipIf(process.platform === 'win32')('scan does not follow an .nvmrc or package.json link, and the report has no outside bytes', async () => {
    const secret = outsideFile();
    const root = scratch('nx-svc-');
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'svc', engines: { node: '18' } }));
    symlinkSync(secret, path.join(root, '.nvmrc'));
    const scanned = await scanProject(root);
    expect(JSON.stringify(scanned)).not.toContain(SENTINEL);
    expect(scanned.nodeVersions.map((v) => v.declared)).toEqual(['18']);
    expect(scanned.fileStatus).toContainEqual({ file: '.nvmrc', status: 'skipped', reason: 'symbolic link' });

    const linked = scratch('nx-svc-');
    symlinkSync(secret, path.join(linked, 'package.json'));
    const viaLink = await scanProject(linked);
    expect(JSON.stringify(viaLink)).not.toContain(SENTINEL);
    expect(viaLink.nodeVersions).toEqual([]);
    expect(viaLink.fileStatus).toContainEqual({ file: 'package.json', status: 'skipped', reason: 'symbolic link' });
    expect(realProject.exists(path.join(linked, 'package.json'))).toBe(false);
    expect(realProject.readText(path.join(linked, 'package.json'))).toBeNull();
    expect(realProbe().readText(path.join(linked, 'package.json'))).toBeNull();
  });

  it.skipIf(process.platform === 'win32')('a package-lock.json link is not a lockfile and its body is not an error message', async () => {
    const secret = outsideFile();
    const root = scratch('nx-svc-');
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'svc' }));
    symlinkSync(secret, path.join(root, 'package-lock.json'));
    const scanned = await scanProject(root);
    expect(JSON.stringify(scanned)).not.toContain(SENTINEL);
    expect(scanned.packageManager).toBeNull();
    expect(scanned.fileStatus).toContainEqual({ file: 'package-lock.json', status: 'skipped', reason: 'symbolic link' });
    expect(() => readLockfile(root)).toThrow(/package-lock\.json is a symbolic link/);
    try { readLockfile(root); } catch (e) { expect((e as Error).message).not.toContain(SENTINEL); }
  });

  it.skipIf(process.platform === 'win32')('doctor names the link and does not print the outside file', async () => {
    const secret = outsideFile();
    const root = scratch('nx-svc-');
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'svc', engines: { node: '18' } }));
    symlinkSync(secret, path.join(root, 'package-lock.json'));
    symlinkSync(secret, path.join(root, '.npmrc'));
    const report = await runDoctorV2({
      project: root,
      noProbes: true,
      base,
      planner: async () => { throw new Error('plan not used'); },
    }, realProbe());
    const text = JSON.stringify(report);
    expect(text).not.toContain(SENTINEL);
    const lock = report.checks.find((c) => c.name === 'lockfile');
    const npmrc = report.checks.find((c) => c.name === 'project-npmrc');
    expect(lock?.detail).toContain('symbolic link');
    expect(lock?.code).toBe('NX-E402');
    expect(npmrc?.detail).toContain('symbolic link');
    expect(npmrc?.status).toBe('warn');
  });
});
