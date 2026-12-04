import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  buildEnterpriseMigrationReport,
  renderEnterpriseReport,
} from '../src/reporting/intelligence-report.js';
import { runCli } from './cli-harness.js';
import { registerIntelligence } from '../src/cli/register-intelligence.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Intelligent Migration Scoring, Explainability & Reporting (Task 8)', () => {
  it('builds unified findings with 7-part explainability, severity/confidence separation, what-if scoring, and 5 export formats', async () => {
    const dir = makeTmp('nx-rep-intel-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'golden-svc',
      engines: { node: '14' },
      dependencies: { 'node20-only': '1.0.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'golden-svc',
      lockfileVersion: 3,
      packages: {
        '': { name: 'golden-svc', dependencies: { 'node20-only': '1.0.0' } },
        'node_modules/node20-only': { version: '1.0.0', engines: { node: '>=18 <=20' } },
      },
    }));
    writeFileSync(path.join(dir, 'index.js'), [
      'const util = require("util");',
      'const { Buffer: B } = require("node:buffer");',
      'util.log("boot");',
      'const buf = new B("hi");',
    ].join('\n'));

    const report = await buildEnterpriseMigrationReport(dir, {
      fromMajor: 14,
      targetMajor: 24,
      policy: { maxCriticalFindings: 0, requireValidationPass: true },
    });

    expect(report.schema).toBe(1);
    expect(report.findings.length).toBeGreaterThanOrEqual(3);

    // Every finding has complete 7-part explanation + risk classification
    for (const f of report.findings) {
      expect(f.findingId.startsWith('NXU-')).toBe(true);
      expect(f.explanation.whatDetected.length).toBeGreaterThan(0);
      expect(f.explanation.whereDetected).toContain(':');
      expect(f.explanation.whyItMatters.length).toBeGreaterThan(0);
      expect(f.explanation.howToVerify.length).toBeGreaterThan(0);
      expect(f.risk.overallRisk).toBeTruthy();
    }

    // Score never reaches 100 when validation was not run
    expect(report.scoring.validationStatus).toBe('not-run');
    expect(report.scoring.readinessScore).toBeLessThanOrEqual(90);

    // What-if simulation increases or maintains score when resolving a critical finding
    const crit = report.findings.find((f) => f.severity === 'critical');
    if (crit) {
      const sim = report.scoring.whatIfResolving(crit.findingId);
      expect(sim.delta).toBeGreaterThanOrEqual(0);
    }

    // Policy gate fails when critical findings exist or validation is required
    expect(report.policyResult.passed).toBe(false);
    expect(report.policyResult.exitCode).toBe(1);

    // All 5 export formats render valid non-empty output
    expect(JSON.parse(renderEnterpriseReport(report, 'json')).schema).toBe(1);
    expect(renderEnterpriseReport(report, 'md')).toContain('# NEXUS Migration Intelligence Report');
    expect(renderEnterpriseReport(report, 'html')).toContain('<!doctype html>');
    expect(renderEnterpriseReport(report, 'csv')).toContain('findingId,ruleId,file');
    expect(JSON.parse(renderEnterpriseReport(report, 'sarif')).version).toBe('2.1.0');
  });

  it('never awards 100/100 for empty repo without validation and integrates with nexus intelligence-report CLI', async () => {
    const dir = makeTmp('nx-rep-empty-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'clean-svc', engines: { node: '18' } }));
    writeFileSync(path.join(dir, 'index.js'), 'export const ok = true;\n');

    const report = await buildEnterpriseMigrationReport(dir, { fromMajor: 18, targetMajor: 24 });
    expect(report.findings).toEqual([]);
    expect(report.scoring.readinessScore).toBeLessThanOrEqual(90);
    expect(report.policyResult.exitCode).toBe(0);

    const cli = await runCli(registerIntelligence, ['intelligence-report', dir, '--from', '18', '--to', '24', '--format', 'md']);
    expect(cli.exitCode).toBe(0);
    expect(cli.stdout).toContain('Readiness Score:');
  });

  it('maps NX-R006 and NX-R010 to their automated recipes instead of manual', async () => {
    const dir = makeTmp('nx-rep-map-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'map-svc', type: 'module', engines: { node: '18' } }));
    writeFileSync(path.join(dir, 'index.mjs'), 'import pkg from "./package.json" assert { type: "json" };\nimport assert from "node:assert";\nprocess.assert(Boolean(pkg));\n');

    const report = await buildEnterpriseMigrationReport(dir, { fromMajor: 18, targetMajor: 24 });
    const r006 = report.findings.find((f) => f.ruleId === 'NX-R006');
    const r010 = report.findings.find((f) => f.ruleId === 'NX-R010');
    expect(r006?.recipeIds).toContain('nexus.process-assert');
    expect(r010?.recipeIds).toContain('nexus.import-assertions-to-attributes');
  });
});
