import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildEnterpriseMigrationReport, renderEnterpriseReport } from '../src/reporting/intelligence-report.js';
import { runValidationPipeline } from '../src/healing/validation-pipeline.js';
import { runInventory } from '../src/commands/inventory.js';
import type { InventorySnapshotLike } from '../src/inventory/compare.js';

const temps: string[] = [];

function makeTempProject(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-wiring-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) {
    const d = temps.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe('Pipeline Wiring: Status Model, 8-Field Evidence, Inventory Diff & Helm/K8s', () => {
  it('wires migrationStatus, 8-field evidenceRecommendations, and notEvaluated into buildEnterpriseMigrationReport', async () => {
    const dir = makeTempProject();
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'wiring-report-fixture',
        version: '1.0.0',
        engines: { node: '>=16' },
        dependencies: { 'obscure-unindexed-pkg-xyz': '^1.0.0' },
      }),
    );
    writeFileSync(path.join(dir, 'index.js'), 'const u = require("url").parse("https://example.com");\n');

    const report = await buildEnterpriseMigrationReport(dir, { fromMajor: 16, targetMajor: 24 });

    expect(report.migrationStatus.status).toBe('BLOCKED');
    expect(report.notEvaluated.checks).toContain('runtime-validation');
    expect(report.evidenceRecommendations.length).toBe(report.findings.length);
    for (const rec of report.evidenceRecommendations) {
      expect(rec.whatIsWrong).toBeTruthy();
      expect(rec.why).toBeTruthy();
      expect(rec.file).toBeTruthy();
      expect(rec.target).toBeTruthy();
      expect(rec.fix).toBeTruthy();
      expect(typeof rec.safeToAutomate).toBe('boolean');
      expect(rec.risk).toBeTruthy();
      expect(rec.howToValidate).toBeTruthy();
    }

    const md = renderEnterpriseReport(report, 'md');
    expect(md).toContain('**Migration Status:** BLOCKED');
    expect(md).toContain('## Not Evaluated');

    const html = renderEnterpriseReport(report, 'html');
    expect(html).toContain('Migration Status:</strong> BLOCKED');
    expect(html).toContain('Not Evaluated:');
  });

  it('wires Helm/K8s analysis, inventory baseline diff, and migrationStatus into runValidationPipeline', async () => {
    const dir = makeTempProject();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'wiring-val-fixture', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'index.js'),
      [
        "const express = require('express');",
        'const app = express();',
        "app.get('/health', (_req, res) => res.end('ok'));",
        "app.get('/orders', (_req, res) => res.end('[]'));",
      ].join('\n'),
    );
    mkdirSync(path.join(dir, 'helm', 'templates'), { recursive: true });
    writeFileSync(path.join(dir, 'helm', 'Chart.yaml'), 'apiVersion: v2\nname: svc\nversion: 1.0.0\n');
    writeFileSync(path.join(dir, 'helm', 'values.yaml'), 'image: node:16-alpine\n');
    writeFileSync(path.join(dir, 'helm', 'templates', 'deploy.yaml'), 'image: "{{ .Values.image }}"\n');

    const baselineInventory = runInventory({ dir, format: 'json' }).stdout as InventorySnapshotLike;

    writeFileSync(
      path.join(dir, 'index.js'),
      [
        "const express = require('express');",
        'const app = express();',
        "app.get('/health', (_req, res) => res.end('ok'));",
      ].join('\n'),
    );
    const currentInventory = runInventory({ dir, format: 'json' }).stdout as InventorySnapshotLike;

    const res = await runValidationPipeline(dir, {
      targetMajor: 24,
      executeScripts: false,
      baselineInventory,
      currentInventory,
    });

    expect(res.helmK8sReport?.helmChartsFound).toBe(1);
    expect(res.helmK8sReport?.findings.some((f) => f.status === 'incompatible-pin')).toBe(true);
    expect(res.helmK8sReport?.findings.some((f) => f.status === 'needs-review')).toBe(true);
    expect(res.inventoryDiff?.regressionDetected).toBe(true);
    expect(res.inventoryDiff?.missingRoutes).toEqual(['GET /orders']);
    expect(res.overallPassed).toBe(false);
    expect(res.migrationStatus.status).toBe('BLOCKED');
    expect(res.unresolvedBlockers.some((b) => b.includes('Helm/K8s:'))).toBe(true);
    expect(res.unresolvedBlockers.some((b) => b.includes('Inventory baseline regression:'))).toBe(true);
  });
});
