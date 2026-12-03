import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderCompareHtml, renderFullHtml } from '../src/core/html-report.js';
import { renderExecutiveHtml, renderFleetHtml, type FleetHtmlStatus } from '../src/core/fleet-html.js';
import { writeReport, type MigrationReport } from '../src/commands/report.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function sampleReport(count = 1): MigrationReport {
  const register = Array.from({ length: count }, (_, i) => ({
    id: `MIG-${String(i + 1).padStart(3, '0')}`,
    kbId: 'KB-045',
    ruleId: 'NX-R016',
    severity: 'must-fix' as const,
    confidence: 'SAFE' as const,
    location: `src/file-${i}.js:${i + 1}`,
    status: 'open' as const,
    owner: null,
    evidence: `src/file-${i}.js:${i + 1}`,
  }));
  return {
    projectDir: '/tmp/sample',
    from: 14,
    to: 24,
    scan: {
      nodeVersions: [], hasTypescript: false, frameworks: [], packageManager: 'npm', files: [],
      moduleType: null, scriptNames: [], workspaces: [], lockfiles: [], ci: [], processManagers: [], nativeHints: [], generatedDirs: [], warnings: [],
      upgrade: { target: 24, supportedSources: [14, 16, 18, 20, 22], declaredMajors: [14], canUpgradeTo24: true },
      fileStatus: [], enginesClass: null, typesNode: null, suggestions: [], notScanned: [],
    },
    plan: {
      from: 14, to: 24, majorsEvaluated: [16, 18, 20, 22, 24], entries: [], continuous: [], majorsWithoutEntries: [], unresearchedMajors: [],
      checkedOn: '2026-11-28', upgrade: { supported: true, sources: [14, 16, 18, 20, 22], target: 24, note: '' },
    },
    detect: {
      dir: '/tmp/sample', filesScanned: 1, configFilesScanned: 0, findings: [], errors: [], skipped: [],
      countsBySeverity: { 'must-fix': count, 'requires-testing': 0, verify: 0, recommended: 0 },
      unproven: [], coverage: { resolved: count, total: count, ratio: 1, byConfidence: { SAFE: count, REVIEW: 0, UNPROVEN: 0 }, files: { total: 1, analysed: 1, skipped: 0, errored: 0 } },
      verdict: 'FINDINGS', complete: true, files: [],
      duplicatesCollapsed: 0,
      stats: { filesDiscovered: 1, parseFailures: 0 },
    },
    register,
    stagesNotRun: [{ stage: 'build', status: 'not run' }],
  };
}

describe('HTML accessibility & size budget gates (T78-T80)', () => {
  it('enforces size budgets: base <= 120 KB and 2,000 findings <= 1.5 MB', () => {
    const base = renderFullHtml(sampleReport(1));
    expect(Buffer.byteLength(base, 'utf8')).toBeLessThanOrEqual(120 * 1024);

    const large = renderFullHtml(sampleReport(2000));
    expect(Buffer.byteLength(large, 'utf8')).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('enforces structural a11y & CSP across all 4 HTML artefacts', () => {
    const rep = sampleReport(1);
    const fleet: FleetHtmlStatus = { head: 'h', activeService: 's', services: [{ name: 's', from: 14, state: 'done' }] };
    const pages = [renderFullHtml(rep), renderCompareHtml(rep, rep), renderFleetHtml(fleet), renderExecutiveHtml(fleet)];
    for (const html of pages) {
      expect(html).toContain("connect-src 'none'");
      expect(html).toContain('scope="col"');
      expect(html).not.toMatch(/tabindex="[1-9]/);
    }
  });

  it('report --format all writes all 7 artefacts in one pass (T83)', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'nexus-all-'));
    temps.push(out);
    await writeReport(path.resolve('fixtures/sample-service'), 18, 24, out, 'all');
    for (const f of ['report.json', 'report.md', 'findings.jsonl', 'findings.csv', 'findings.sarif', 'findings.junit.xml', 'full-report.html']) {
      expect(existsSync(path.join(out, f))).toBe(true);
    }
  });
});
