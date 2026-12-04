import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeEcosystemDependencies } from '../src/deps/ecosystem-intel.js';
import { createSnapshotRegistryProvider } from '../src/deps/snapshot-import.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';
import { analyzeHelmAndK8s } from '../src/scanner/helm-analyzer.js';
import { runInventory } from '../src/commands/inventory.js';
import { compareInventoryBaselines, type InventorySnapshotLike } from '../src/inventory/compare.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('WS0.2 Stress Fixture Generator, WS2.3 Snapshot Importer, WS5.2 Helm/K8s & WS8.1 Inventory Diff', () => {
  it('generates Profile C stress fixture with ground truth and analyzes Kafka architecture', async () => {
    const dir = makeTmp('nx-gen-c-');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-fixture.mjs'), '--profile', 'C', '--out', dir], {
      cwd: ROOT,
      stdio: 'ignore',
    });
    const gt = JSON.parse(readFileSync(path.join(dir, 'expected-ground-truth.json'), 'utf8')) as {
      expectedDependenciesCount: number;
      expectedRoutesCount: number;
      expectedKafkaTopicsCount: number;
    };
    expect(gt.expectedDependenciesCount).toBe(522);
    expect(gt.expectedRoutesCount).toBe(40);
    expect(gt.expectedKafkaTopicsCount).toBe(55);

    const kafka = await analyzeKafkaArchitecture(dir);
    expect(kafka.clientsDetected).toContain('kafkajs');
    expect(kafka.topics.length).toBeGreaterThanOrEqual(55);
    expect(kafka.dlqDetected).toBe(false);
    expect(kafka.gracefulShutdownHooked).toBe(false);
    expect(kafka.findings.length).toBeGreaterThan(0);
  }, 30_000);

  it('imports offline registry snapshot JSON to raise dependency coverage with zero network calls', async () => {
    const dir = makeTmp('nx-snap-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'snap-svc',
      dependencies: { 'private-core': '^1.0.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'snap-svc',
      lockfileVersion: 3,
      packages: {
        '': { name: 'snap-svc', dependencies: { 'private-core': '^1.0.0' } },
        'node_modules/private-core': { version: '1.0.0' },
      },
    }));
    const snapFile = path.join(dir, 'registry-snapshot.json');
    writeFileSync(snapFile, JSON.stringify([
      {
        name: 'private-core',
        latestVersion: '2.0.0',
        versions: [
          { version: '1.0.0', enginesNode: '>=16 <=20' },
          { version: '2.0.0', enginesNode: '>=22' },
        ],
      },
    ]));

    const provider = createSnapshotRegistryProvider(snapFile);
    const rep = await analyzeEcosystemDependencies(dir, { fromMajor: 16, targetMajor: 24, registryProvider: provider });
    const pkg = rep.packages.find((p) => p.name === 'private-core');
    expect(pkg?.recommendedVersion).toBe('2.0.0');
  });

  it('flags hardcoded Node pins and marks templated Helm images as needs-review', async () => {
    const dir = makeTmp('nx-helm-');
    mkdirSync(path.join(dir, 'templates'), { recursive: true });
    writeFileSync(path.join(dir, 'Chart.yaml'), 'apiVersion: v2\nname: demo-chart\nversion: 1.0.0\n');
    writeFileSync(path.join(dir, 'values.yaml'), 'image: node:16-alpine\n');
    writeFileSync(path.join(dir, 'templates', 'deploy.yaml'), 'image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"\n');

    const helm = await analyzeHelmAndK8s(dir, 24);
    expect(helm.helmChartsFound).toBe(1);
    expect(helm.findings.some((f) => f.status === 'incompatible-pin' && f.declaredMajor === 16)).toBe(true);
    expect(helm.findings.some((f) => f.status === 'needs-review')).toBe(true);
  });

  it('detects missing routes via compareInventoryBaselines after migration', () => {
    const dir = makeTmp('nx-inv-diff-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'inv-svc', dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(dir, 'routes.js'), [
      "const express = require('express');",
      'const app = express();',
      "app.get('/health', (_req, res) => res.end('ok'));",
      "app.get('/orders', (_req, res) => res.end('[]'));",
    ].join('\n'));

    const before = runInventory({ dir, format: 'json' }).stdout as InventorySnapshotLike;
    const unchanged = compareInventoryBaselines(before, before);
    expect(unchanged.regressionDetected).toBe(false);

    writeFileSync(path.join(dir, 'routes.js'), [
      "const express = require('express');",
      'const app = express();',
      "app.get('/health', (_req, res) => res.end('ok'));",
    ].join('\n'));
    const after = runInventory({ dir, format: 'json' }).stdout as InventorySnapshotLike;
    const diff = compareInventoryBaselines(before, after);
    expect(diff.regressionDetected).toBe(true);
    expect(diff.missingRoutes).toContain('GET /orders');
  });
});
