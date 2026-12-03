import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyTypeAwarePass } from '../src/detect/type-aware.js';
import { detectInDir } from '../src/detect/index.js';
import { annotateFindings, validateHit } from '../src/detect/validate.js';
import { scanProject } from '../src/scanner/index.js';
import { makeDir } from './helpers.js';

const hit = {
  file: 'a.js',
  line: 1,
  ruleId: 'NX-R001',
  severity: 'must-fix' as const,
  message: 'removed',
  confidence: 'SAFE' as const,
};

describe('scan discovery', () => {
  it('keeps lockfile precedence and says when more than one lockfile exists', async () => {
    const report = await scanProject(makeDir({
      'package.json': JSON.stringify({ name: 'svc', packageManager: 'yarn@1.22.22' }),
      'pnpm-lock.yaml': 'lockfileVersion: 9\n',
      'yarn.lock': '',
      'package-lock.json': '{}',
    }));
    expect(report.packageManager).toBe('pnpm');
    expect(report.lockfiles.map((l) => l.file)).toEqual(['pnpm-lock.yaml', 'yarn.lock', 'package-lock.json']);
    expect(report.warnings.some((w) => w.startsWith('more than one lockfile'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('packageManager is yarn') && w.includes('selected pnpm'))).toBe(true);
  });

  it('reads npm workspaces, pnpm workspace packages, scripts, and disagreeing module types', async () => {
    const dir = makeDir({
      'package.json': JSON.stringify({
        name: 'root',
        type: 'commonjs',
        workspaces: ['packages/*'],
        scripts: { test: 'vitest', build: 'tsc' },
        dependencies: { express: '4.18.2', vitest: '2.0.0' },
      }),
      'pnpm-workspace.yaml': 'packages:\n  - "libs/*"\n',
      'packages/a/package.json': JSON.stringify({ name: 'a', type: 'module', engines: { node: '18' } }),
      'package-lock.json': '{}',
    });
    const report = await scanProject(dir);
    expect(report.workspaces).toEqual(['packages/*', 'libs/*']);
    expect(report.scriptNames).toEqual(['build', 'test']);
    expect(report.frameworks).toEqual(['Express', 'Vitest']);
    expect(report.moduleType).toBe('commonjs');
    expect(report.warnings.some((w) => w.includes('type fields disagree') && w.includes('packages/a/package.json=module'))).toBe(true);
    expect(report.nodeVersions.some((v) => v.file.startsWith('packages/a/package.json') && v.declared === '18')).toBe(true);
  });
});

describe('finding validation', () => {
  it('confirms a SAFE must-fix only when the target has reached the rule major', () => {
    const on24 = validateHit(hit, { sourceMajor: 18, targetMajor: 24 });
    expect(on24.status).toBe('confirmed');
    expect(on24.sinceMajor).toBe(22);
    expect(on24.source).toMatch(/^https:\/\/nodejs\.org\//);

    const on20 = validateHit(hit, { sourceMajor: 18, targetMajor: 20 });
    expect(on20.status).toBe('not-applicable');
    expect(on20.reason).toContain('Target Node 20');
  });

  it('does not confirm a must-fix whose binding is only REVIEW', () => {
    const judged = validateHit({ ...hit, confidence: 'REVIEW' }, { sourceMajor: 18, targetMajor: 24 });
    expect(judged.status).toBe('needs-review');
    expect(judged.reason).toContain('not treated as confirmed');
  });

  it('marks an unresolved hit as unable to validate and a non-removal as likely', () => {
    expect(validateHit({ ...hit, confidence: 'UNPROVEN' }, { sourceMajor: null, targetMajor: 24 }).status).toBe('unable-to-validate');
    const deprecated = validateHit({ ...hit, ruleId: 'NX-R009', severity: 'verify' }, { sourceMajor: 16, targetMajor: 24 });
    expect(deprecated.status).toBe('likely');
    expect(deprecated.reason).toContain('Source major is Node 16');
  });

  it('collapses an identical hit and keeps a different line', () => {
    const out = annotateFindings([hit, { ...hit }, { ...hit, line: 4 }], { sourceMajor: 18, targetMajor: 24 });
    expect(out.duplicatesCollapsed).toBe(1);
    expect(out.findings.map((f) => f.line)).toEqual([1, 4]);
    expect(out.findings[0]?.validation).toBe('confirmed');
  });
});

describe('detect column, validation, and type-aware suppression', () => {
  it('records a column and a confirmed status for crypto.createCipher on a Node 24 hop', async () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'svc' }),
      'src/crypto-legacy.js': "const crypto = require('crypto');\ncrypto.createCipher('aes-192-ecb', 'k');\n",
    });
    const report = await detectInDir(dir, { sourceMajor: 18, targetMajor: 24 });
    const found = report.findings.find((f) => f.ruleId === 'NX-R001');
    expect(found?.line).toBe(2);
    expect(found?.column).toBeGreaterThan(0);
    expect(found?.validation).toBe('confirmed');
    expect(found?.sinceMajor).toBe(22);
    expect(report.duplicatesCollapsed).toBe(0);
    expect(report.stats.filesDiscovered).toBeGreaterThan(0);
    expect(report.stats.parseFailures).toBe(0);

    const early = await detectInDir(dir, { sourceMajor: 16, targetMajor: 20 });
    expect(early.findings.find((f) => f.ruleId === 'NX-R001')?.validation).toBe('not-applicable');
  });

  it('drops a createCipher hit whose TypeScript type is not the crypto module', () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'typed' }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext' }, include: ['src'] }),
      'src/box.ts': 'const box = { createCipher(): number { return 1; } };\nbox.createCipher();\n',
      'src/real.ts': "import crypto from 'crypto';\ncrypto.createCipher('aes-192-ecb', 'k');\n",
    });
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const report = {
      dir,
      filesScanned: 2,
      configFilesScanned: 0,
      findings: [
        { file: 'src/box.ts', line: 2, ruleId: 'NX-R001' as const, severity: 'must-fix' as const, message: 'removed', confidence: 'SAFE' as const },
        { file: 'src/real.ts', line: 2, ruleId: 'NX-R001' as const, severity: 'must-fix' as const, message: 'removed', confidence: 'SAFE' as const },
      ],
      errors: [],
      skipped: [],
      countsBySeverity: { 'must-fix': 2, 'requires-testing': 0, verify: 0, recommended: 0 },
      unproven: [],
      coverage: { resolved: 2, total: 2, ratio: 1, byConfidence: { SAFE: 2, REVIEW: 0, UNPROVEN: 0 }, files: { total: 2, analysed: 2, skipped: 0, errored: 0 } },
      verdict: 'FINDINGS' as const,
      complete: true,
      files: [],
      duplicatesCollapsed: 0,
      stats: { filesDiscovered: 2, parseFailures: 0 },
    };
    writeFileSync(path.join(dir, 'src/box.ts'), 'const box = { createCipher(): number { return 1; } };\nbox.createCipher();\n');
    writeFileSync(path.join(dir, 'src/real.ts'), "import crypto from 'crypto';\ncrypto.createCipher('aes-192-ecb', 'k');\n");
    const adjusted = applyTypeAwarePass(dir, report);
    expect(adjusted.findings.map((f) => f.file)).toEqual(['src/real.ts']);
    expect(adjusted.typeAware.suppressedNonNode).toBe(1);
  });
});
