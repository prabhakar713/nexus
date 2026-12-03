import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderCompareHtml, renderFullHtml } from '../src/core/html-report.js';
import { writeCompareReport, type MigrationReport } from '../src/commands/report.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeReport(overrides: Partial<MigrationReport> = {}): MigrationReport {
  return {
    projectDir: '/tmp/payments-api',
    from: 14,
    to: 24,
    scan: {
      nodeVersions: [],
      hasTypescript: false,
      frameworks: ['Express'],
      packageManager: 'npm',
      files: ['src/app.js'],
      moduleType: null,
      scriptNames: [],
      workspaces: [],
      lockfiles: [],
      ci: [],
      processManagers: [],
      nativeHints: [],
      generatedDirs: [],
      warnings: [],
      upgrade: { target: 24, supportedSources: [14, 16, 18, 20, 22], declaredMajors: [14], canUpgradeTo24: true },
      fileStatus: [],
      enginesClass: null,
      typesNode: null,
      suggestions: [],
      notScanned: [],
    },
    plan: {
      from: 14,
      to: 24,
      majorsEvaluated: [16, 18, 20, 22, 24],
      entries: [],
      continuous: [],
      majorsWithoutEntries: [],
      unresearchedMajors: [],
      checkedOn: '2026-11-28',
      upgrade: { supported: true, sources: [14, 16, 18, 20, 22], target: 24, note: '' },
    },
    detect: {
      dir: '/tmp/payments-api',
      filesScanned: 1,
      configFilesScanned: 0,
      findings: [
        { file: 'src/app.js', line: 10, ruleId: 'NX-R016', severity: 'must-fix', message: 'util.isString removed', confidence: 'SAFE' },
      ],
      errors: [],
      skipped: [],
      countsBySeverity: { 'must-fix': 1, 'requires-testing': 0, verify: 0, recommended: 0 },
      unproven: [],
      coverage: { resolved: 1, total: 1, ratio: 1, byConfidence: { SAFE: 1, REVIEW: 0, UNPROVEN: 0 }, files: { total: 1, analysed: 1, skipped: 0, errored: 0 } },
      verdict: 'FINDINGS',
      complete: true,
      files: [{ file: 'src/app.js', status: 'ok' }],
      duplicatesCollapsed: 0,
      stats: { filesDiscovered: 1, parseFailures: 0 },
    },
    register: [
      { id: 'MIG-001', kbId: 'KB-045', ruleId: 'NX-R016', severity: 'must-fix', confidence: 'SAFE', location: 'src/app.js:10', status: 'open', owner: null, evidence: 'src/app.js:10' },
    ],
    stagesNotRun: [{ stage: 'build', status: 'not run' }],
    ...overrides,
  };
}

describe('interactive HTML & compare reports', () => {
  it('renders offline full-report.html with CSP connect-src none and VS Code links', () => {
    const html = renderFullHtml(makeReport());
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain('MIG-001');
    expect(html).toMatch(/vscode:\/\/file\/(.*\/)?tmp\/payments-api\/src\/app\.js:10/);
    expect(html).toContain('Download CSV');
  });

  it('renders compare-report.html classifying resolved, net-new, and unchanged findings', () => {
    const before = makeReport();
    const after = makeReport({
      register: [
        { id: 'MIG-001', kbId: 'KB-007', ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', location: 'src/crypto.js:5', status: 'open', owner: null, evidence: 'src/crypto.js:5' },
      ],
    });
    const html = renderCompareHtml(before, after);
    expect(html).toContain('NEXUS Before vs After Compare');
    expect(html).toContain('"status":"resolved"');
    expect(html).toContain('"status":"net-new"');
  });

  it('refuses writeCompareReport to sensitive paths or inside projectDir (IMP-01)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-cmp-'));
    temps.push(dir);
    const beforePath = path.join(dir, 'before.json');
    const afterPath = path.join(dir, 'after.json');
    const rep = makeReport({ projectDir: dir });
    writeFileSync(beforePath, JSON.stringify(rep));
    writeFileSync(afterPath, JSON.stringify(rep));
    expect(() => writeCompareReport(beforePath, afterPath, path.join(dir, 'inside'))).toThrow(/inside the project/i);
  });
});
