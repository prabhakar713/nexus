import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanProject } from '../src/scanner/index.js';
import { analyzeCompatibilityV2 } from '../src/compat/engine-v2.js';
import { CompatRuleRegistry, createDefaultCompatRegistry } from '../src/compat/rule-registry.js';
import { runCli } from './cli-harness.js';
import { registerCompat } from '../src/cli/register-compat.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Next-Gen Repository Scanner & Compatibility Intelligence Engine (Task 3)', () => {
  it('detects runtime configs (package.json, .nvmrc, .node-version, .npmrc, Dockerfile, compose, CI, K8s, Serverless) with line refs & conflicts', async () => {
    const dir = makeTmp('nx-scan-v2-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'monorepo-root',
      workspaces: ['apps/*'],
      engines: { node: '>=16.0.0' },
      dependencies: { express: '^4.18.0', sharp: '0.32.0' },
    }));
    writeFileSync(path.join(dir, '.nvmrc'), '18\n');
    writeFileSync(path.join(dir, '.node-version'), '20.11.0\n');
    writeFileSync(path.join(dir, '.npmrc'), '//registry.npmjs.org/:_authToken=SECRET_DO_NOT_READ\n');
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:18-alpine\nWORKDIR /app\n');
    writeFileSync(path.join(dir, 'docker-compose.yml'), 'services:\n  api:\n    image: node:20-slim\n');
    writeFileSync(path.join(dir, 'serverless.yml'), 'service: api\nprovider:\n  name: aws\n  runtime: nodejs18.x\n');
    mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'jobs:\n  test:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n');
    mkdirSync(path.join(dir, 'k8s'), { recursive: true });
    writeFileSync(path.join(dir, 'k8s', 'deployment.yaml'), 'spec:\n  containers:\n    - image: node:16-alpine\n');
    mkdirSync(path.join(dir, 'apps', 'svc-a'), { recursive: true });
    writeFileSync(path.join(dir, 'apps', 'svc-a', 'package.json'), JSON.stringify({ name: '@repo/svc-a', type: 'module', engines: { node: '>=14' } }));
    writeFileSync(path.join(dir, 'apps', 'svc-a', 'index.mts'), 'export const x: number = 1;\n');
    writeFileSync(path.join(dir, 'apps', 'svc-a', 'legacy.cjs'), 'module.exports = {};\n');

    const report = await scanProject(dir);
    expect(report.npmrcFiles).toEqual(['.npmrc']);
    expect(report.versionLocations?.some((v) => v.kind === 'serverless' && v.declared === '18' && v.line === 4)).toBe(true);
    expect(report.versionLocations?.some((v) => v.kind === 'dockerfile' && v.line === 1)).toBe(true);
    expect(report.versionLocations?.some((v) => v.kind === 'nvmrc' && v.line === 1)).toBe(true);
    expect(report.versionConflicts?.length).toBeGreaterThan(0);
    expect(report.versionConflicts?.[0]?.majors).toEqual([14, 16, 18, 20]);
    expect(report.nativeHints).toContain('sharp');
    expect(report.sourceStats?.ts).toBeGreaterThanOrEqual(1);
    expect(report.sourceStats?.cjs).toBeGreaterThanOrEqual(1);
  });

  it('supports excludeGlobs and AbortSignal cancellation cleanly', async () => {
    const dir = makeTmp('nx-scan-excl-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'excl', engines: { node: '18' } }));
    mkdirSync(path.join(dir, 'ignored-sub'), { recursive: true });
    writeFileSync(path.join(dir, 'ignored-sub', 'package.json'), JSON.stringify({ name: 'sub', engines: { node: '14' } }));

    const filtered = await scanProject(dir, { excludeGlobs: ['**/ignored-sub/**'] });
    expect(filtered.versionConflicts).toBeUndefined();

    const ac = new AbortController();
    ac.abort();
    await expect(scanProject(dir, { signal: ac.signal })).rejects.toThrow(/AbortSignal/);
    await expect(analyzeCompatibilityV2(dir, { signal: ac.signal })).rejects.toThrow(/AbortSignal/);
  });

  it('evaluates Node 14 -> 24 intermediate hops, AST deprecations, false positives, and strict dependency engines', async () => {
    const dir = makeTmp('nx-compat-v2-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'legacy-app',
      engines: { node: '14' },
      dependencies: { 'node20-only-pkg': '1.0.0', bcrypt: '5.1.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'legacy-app',
      lockfileVersion: 3,
      packages: {
        '': { name: 'legacy-app', dependencies: { 'node20-only-pkg': '1.0.0', bcrypt: '5.1.0' } },
        'node_modules/node20-only-pkg': {
          version: '1.0.0',
          engines: { node: '>=18 <=20' },
          deprecated: 'unmaintained',
        },
        'node_modules/bcrypt': { version: '5.1.0', hasInstallScript: true },
      },
    }));
    writeFileSync(path.join(dir, 'app.js'), [
      "const util = require('util');",
      "const fs = require('fs');",
      "util.log('hello');",
      "fs.rmdir('/tmp/x', { recursive: true }, () => {});",
      "// False-positive guard: local shadowed util object",
      'function shadow() { const util = { log: () => {} }; util.log("safe"); }',
    ].join('\n'));

    const res = await analyzeCompatibilityV2(dir, { fromMajor: 14, targetMajor: 24 });
    expect(res.intermediateHops).toEqual([
      { from: 14, to: 16 },
      { from: 16, to: 18 },
      { from: 18, to: 20 },
      { from: 20, to: 22 },
      { from: 22, to: 24 },
    ]);
    expect(res.findings.some((f) => f.ruleId === 'NX-R008' && f.autoFixAvailable && f.recipeIds.includes('nexus.util-log-to-console-log'))).toBe(true);
    expect(res.findings.some((f) => f.ruleId === 'NX-R014' && f.autoFixAvailable && f.recipeIds.includes('nexus.fs-rmdir-recursive'))).toBe(true);
    expect(res.findings.some((f) => f.ruleId === 'NX-COMP-DEP-ENGINE' && f.detected.includes('node20-only-pkg'))).toBe(true);
    expect(res.findings.some((f) => f.ruleId === 'NX-COMP-NATIVE-ABI' && f.detected.includes('bcrypt'))).toBe(true);
    // Positive vs negative: shadowed local util.log on line 6 should NOT emit NX-R008
    expect(res.findings.filter((f) => f.ruleId === 'NX-R008' && f.line === 6)).toEqual([]);
    // Unique finding IDs
    const ids = res.findings.map((f) => f.findingId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('supports missing manifests and malformed configs gracefully', async () => {
    const dir = makeTmp('nx-malformed-');
    writeFileSync(path.join(dir, 'serverless.yml'), ': : invalid: [yaml');
    const res = await analyzeCompatibilityV2(dir, { fromMajor: 18, targetMajor: 24 });
    expect(res.scan.fileStatus.some((s) => s.file === 'package.json' && s.status === 'skipped')).toBe(true);
    expect(res.scan.fileStatus.some((s) => s.file === 'serverless.yml' && s.status === 'error')).toBe(true);
  });

  it('allows registering custom rules in CompatRuleRegistry without modifying scanner and works via CLI --v2', async () => {
    const reg: CompatRuleRegistry = createDefaultCompatRegistry();
    reg.registerRule({
      ruleId: 'NX-CUSTOM-001',
      ruleName: 'Custom enterprise check',
      sourceMajor: 18,
      targetMajor: 24,
      domain: 'api',
      severity: 'warning',
      strategy: 'ast',
      matchConditions: {},
      explanation: 'Custom rule',
      evidence: { level: 'documented', source: 'https://nodejs.org' },
      suggestedFix: 'Fix it',
      autoFixAvailable: false,
      recipeIds: [],
      confidenceScore: 0.9,
      documentationUrl: 'https://nodejs.org',
      validationRequirements: ['unit-tests'],
    });
    expect(reg.getRule('NX-CUSTOM-001')?.ruleName).toBe('Custom enterprise check');

    const dir = makeTmp('nx-cli-v2-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cli-v2', engines: { node: '18' } }));
    writeFileSync(path.join(dir, 'index.ts'), "import util from 'node:util';\nutil.log('ok');\n");
    const cli = await runCli(registerCompat, ['compat', 'scan', dir, '--from', '18', '--to', '24', '--v2', '--json']);
    expect([0, 1]).toContain(cli.exitCode);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.schema).toBe(2);
    expect(parsed.findings.some((f: { ruleId: string }) => f.ruleId === 'NX-R008')).toBe(true);
  });
});
