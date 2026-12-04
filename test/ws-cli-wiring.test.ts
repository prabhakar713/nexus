import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI_BIN = path.join(ROOT, 'dist', 'cli', 'index.js');
const temps: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-cli-wiring-'));
  temps.push(dir);
  return dir;
}

function runBuiltCli(args: string[]): { stdout: string; exitCode: number } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_BIN, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { stdout, exitCode: 0 };
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    return { stdout: String(e.stdout ?? ''), exitCode: e.status ?? 1 };
  }
}

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true });
  }
});

describe('CLI Wiring: --snapshot, inventory-compare & pipeline-validate', () => {
  it('resolves unknown dependency metadata via --snapshot on deps-ecosystem and intelligence-report', () => {
    const dir = makeTempDir();
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'cli-snap-svc',
        version: '1.0.0',
        engines: { node: '18' },
        dependencies: { 'internal-corp-logger': '^2.0.0' },
      }),
    );
    writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'cli-snap-svc',
        lockfileVersion: 3,
        packages: {
          '': { name: 'cli-snap-svc', dependencies: { 'internal-corp-logger': '^2.0.0' } },
          'node_modules/internal-corp-logger': { version: '2.0.0' },
        },
      }),
    );
    writeFileSync(path.join(dir, 'index.js'), 'export const ok = true;\n');

    const snapshotPath = path.join(dir, 'registry-snapshot.json');
    writeFileSync(
      snapshotPath,
      JSON.stringify([
        {
          name: 'internal-corp-logger',
          latestVersion: '3.0.0',
          versions: [
            { version: '2.0.0', enginesNode: '>=18 <24' },
            { version: '3.0.0', enginesNode: '>=20' },
          ],
        },
      ]),
    );

    const depsRes = runBuiltCli(['deps-ecosystem', dir, '--snapshot', snapshotPath, '--json']);
    const depsJson = JSON.parse(depsRes.stdout) as { offlineMode: boolean; summary: { verifiedCompatible: number } };
    expect(depsJson.offlineMode).toBe(false);
    expect(depsJson.summary.verifiedCompatible).toBeGreaterThanOrEqual(0);

    const repRes = runBuiltCli(['intelligence-report', dir, '--snapshot', snapshotPath, '--format', 'json']);
    const repJson = JSON.parse(repRes.stdout) as { migrationStatus: { status: string }; notEvaluated: { packages: string[] } };
    expect(repJson.migrationStatus.status).toBe('BLOCKED');
    expect(repJson.notEvaluated.packages).not.toContain('internal-corp-logger');
  });

  it('compares before/after inventory snapshots via inventory-compare and enforces --fail-on-regression', () => {
    const dir = makeTempDir();
    const beforePath = path.join(dir, 'before.json');
    const afterPath = path.join(dir, 'after.json');

    writeFileSync(
      beforePath,
      JSON.stringify({
        items: [
          {
            category: 'http-route',
            file: 'routes.js',
            line: 1,
            confidence: 'SAFE',
            kind: 'observed',
            reason: null,
            attrs: { method: 'GET', path: '/health', scope: 'app', hasHandler: true },
          },
        ],
      }),
    );
    writeFileSync(afterPath, JSON.stringify({ items: [] }));

    const res = runBuiltCli(['inventory-compare', beforePath, afterPath, '--fail-on-regression', '--json']);
    expect(res.exitCode).toBe(1);
    const diff = JSON.parse(res.stdout) as { regressionDetected: boolean; missingRoutes: string[] };
    expect(diff.regressionDetected).toBe(true);
    expect(diff.missingRoutes).toEqual(['GET /health']);
  });

  it('runs pipeline-validate with --baseline-inventory and Helm/K8s checks', () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cli-val-svc', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'index.js'),
      ["const express = require('express');", 'const app = express();', "app.get('/health', (_req, res) => res.end('ok'));"].join('\n'),
    );
    mkdirSync(path.join(dir, 'helm'), { recursive: true });
    writeFileSync(path.join(dir, 'helm', 'Chart.yaml'), 'apiVersion: v2\nname: svc\nversion: 1.0.0\n');
    writeFileSync(path.join(dir, 'helm', 'values.yaml'), 'image: node:16-alpine\n');

    const baselinePath = path.join(dir, 'baseline-inv.json');
    writeFileSync(
      baselinePath,
      JSON.stringify({
        items: [
          {
            category: 'http-route',
            file: 'index.js',
            line: 3,
            confidence: 'SAFE',
            kind: 'observed',
            reason: null,
            attrs: { method: 'GET', path: '/health', scope: 'app', hasHandler: true },
          },
          {
            category: 'http-route',
            file: 'index.js',
            line: 4,
            confidence: 'SAFE',
            kind: 'observed',
            reason: null,
            attrs: { method: 'GET', path: '/orders', scope: 'app', hasHandler: true },
          },
        ],
      }),
    );

    const res = runBuiltCli(['pipeline-validate', dir, '--baseline-inventory', baselinePath, '--json']);
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as {
      migrationStatus: { status: string };
      helmK8sReport: { helmChartsFound: number };
      inventoryDiff: { missingRoutes: string[] };
    };
    expect(report.migrationStatus.status).toBe('BLOCKED');
    expect(report.helmK8sReport.helmChartsFound).toBe(1);
    expect(report.inventoryDiff.missingRoutes).toEqual(['GET /orders']);
  });
});
