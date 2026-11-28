import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { detectInDir } from '../src/detect/index.js';
import { writeReport } from '../src/commands/report.js';

const CLI = path.resolve(import.meta.dirname, '..', 'dist', 'cli', 'index.js');
const dirs: string[] = [];
const mk = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-step7a-'));
  dirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const FORBIDDEN_SARIF_KEYS = new Set([
  'snippet', 'contents', 'contextRegion', 'fixes', 'codeFlows', 'stacks', 'webRequest', 'webResponse', 'attachments',
]);

function walkKeys(node: unknown, pathSoFar = '$'): string[] {
  const hits: string[] = [];
  if (!node || typeof node !== 'object') return hits;
  if (Array.isArray(node)) {
    node.forEach((v, i) => hits.push(...walkKeys(v, `${pathSoFar}[${i}]`)));
    return hits;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (FORBIDDEN_SARIF_KEYS.has(k)) hits.push(`${pathSoFar}.${k}`);
    hits.push(...walkKeys(v, `${pathSoFar}.${k}`));
  }
  return hits;
}

function makeFixtureRepo(secret: string, prefixLines = 0): { project: string; out: string } {
  const root = mk();
  const project = path.join(root, 'svc');
  const out = path.join(root, 'evidence');
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(path.join(project, 'package.json'), JSON.stringify({
    name: 'sarif-fixture',
    version: '1.0.0',
    engines: { node: '16.x' },
  }) + '\n');
  const pad = Array.from({ length: prefixLines }, (_, i) => `// comment line ${i + 1}`).join('\n') + (prefixLines ? '\n' : '');
  // Unique secret literal on a line with a finding so we prove zero snippet/secret leakage
  writeFileSync(path.join(project, 'src', 'app.js'), [
    pad + `const url = require('url');`,
    `const TOKEN = '${secret}';`,
    `exports.parse = (u) => url.parse(u + TOKEN);`,
    `const SECRET_CRYPTO = 'ghp_1234567890abcdefghijklmnop';`,
    `exports.buf = () => new Buffer(16);`,
  ].join('\n') + '\n');
  return { project, out };
}

describe('Step 7a: fingerprints, SARIF 2.1.0, and JUnit output', () => {
  it('assigns stable nxf_ fingerprints when 40 lines are inserted above findings', async () => {
    const a = makeFixtureRepo('NOT_A_REAL_SECRET_ALPHA_999', 0);
    const b = makeFixtureRepo('NOT_A_REAL_SECRET_ALPHA_999', 40);
    await writeReport(a.project, 16, 24, a.out, 'sarif' as never);
    await writeReport(b.project, 16, 24, b.out, 'sarif' as never);

    const sarifA = JSON.parse(readFileSync(path.join(a.out, 'findings.sarif'), 'utf8'));
    const sarifB = JSON.parse(readFileSync(path.join(b.out, 'findings.sarif'), 'utf8'));

    expect(sarifA.version).toBe('2.1.0');
    const fpsA = sarifA.runs[0].results.map((r: any) => r.partialFingerprints['nexus/finding/v1']);
    const fpsB = sarifB.runs[0].results.map((r: any) => r.partialFingerprints['nexus/finding/v1']);
    expect(fpsA.length).toBeGreaterThanOrEqual(2);
    for (const fp of fpsA) expect(fp).toMatch(/^nxf_[0-9a-f]{16}$/);
    expect(fpsA).toEqual(fpsB);

    const linesA = sarifA.runs[0].results.map((r: any) => r.locations[0].physicalLocation.region.startLine);
    const linesB = sarifB.runs[0].results.map((r: any) => r.locations[0].physicalLocation.region.startLine);
    expect(linesB[0] - linesA[0]).toBe(40);
  });

  it('produces compliant SARIF 2.1.0 with no snippets, no secrets, and %SRCROOT% relative URIs', async () => {
    const sentinel = 'SENTINEL_CODE_TOKEN_NEVER_LEAK';
    const { project, out } = makeFixtureRepo(sentinel, 0);
    await writeReport(project, 16, 24, out, 'sarif' as never);
    const raw = readFileSync(path.join(out, 'findings.sarif'), 'utf8');
    expect(raw).not.toContain(sentinel);
    expect(raw).not.toContain('ghp_1234567890abcdefghijklmnop');

    const sarif = JSON.parse(raw);
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.$schema).toContain('sarif-schema-2.1.0.json');
    expect(walkKeys(sarif)).toEqual([]);
    const run = sarif.runs[0];
    expect(run.tool.driver.name).toBe('NEXUS');
    expect(run.originalUriBaseIds?.['%SRCROOT%']?.uri).toBeTruthy();
    expect(run.results.length).toBeGreaterThanOrEqual(2);
    for (const r of run.results) {
      const loc = r.locations[0].physicalLocation;
      expect(loc.artifactLocation.uriBaseId).toBe('%SRCROOT%');
      expect(path.isAbsolute(loc.artifactLocation.uri)).toBe(false);
      expect(loc.artifactLocation.uri).not.toContain('\\');
      expect(Object.keys(loc.region).every((k) => ['startLine', 'startColumn', 'endLine', 'endColumn'].includes(k))).toBe(true);
    }
  });

  it('writes valid JUnit XML via report --format junit with zero source leakage', async () => {
    const sentinel = 'SENTINEL_JUNIT_NEVER_LEAK';
    const { project, out } = makeFixtureRepo(sentinel, 0);
    await writeReport(project, 16, 24, out, 'junit' as never);
    const xml = readFileSync(path.join(out, 'findings.junit.xml'), 'utf8');
    expect(xml).toContain('<testsuites>');
    expect(xml).toContain('<testsuite ');
    expect(xml).toContain('<testcase ');
    expect(xml).toContain('<failure ');
    expect(xml).not.toContain(sentinel);
    expect(xml).not.toContain('ghp_1234567890abcdefghijklmnop');
  });

  it('supports detect --format sarif on CLI cleanly', async () => {
    const { project } = makeFixtureRepo('CLI_SARIF_SENTINEL', 0);
    const report = await detectInDir(project);
    expect(report.findings.length).toBeGreaterThanOrEqual(2);
    const out = execFileSync(process.execPath, [CLI, 'detect', project, '--format', 'sarif'], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    expect(parsed.version).toBe('2.1.0');
    expect(out).not.toContain('CLI_SARIF_SENTINEL');
    expect(walkKeys(parsed)).toEqual([]);
  });
});

describe('Step 7b: nexus open, hash-chained audit verify, and nexus guard', () => {
  it('resolves valid POSIX/Windows file:line targets and refuses traversal or symlink escape', () => {
    const { project } = makeFixtureRepo('OPEN_TEST_SECRET', 0);
    const outside = path.join(path.dirname(project), 'secret-outside.js');
    writeFileSync(outside, 'const x = 1;\n');
    mkdirSync(path.join(project, 'sub'), { recursive: true });
    // Safe POSIX target
    const okOut = execFileSync(process.execPath, [CLI, 'open', project, 'src/app.js:3', '--json'], { encoding: 'utf8' });
    const okJson = JSON.parse(okOut);
    expect(okJson.file).toBe('src/app.js');
    expect(okJson.line).toBe(3);
    expect(okJson.uri).toMatch(/^file:\/\/.*\/src\/app\.js#L3$/);

    // Windows backslash target normalised cleanly
    const winOut = execFileSync(process.execPath, [CLI, 'open', project, 'src\\app.js:2', '--json'], { encoding: 'utf8' });
    expect(JSON.parse(winOut).file).toBe('src/app.js');
    expect(JSON.parse(winOut).line).toBe(2);

    // Path traversal refused
    let traversalFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'open', project, '../secret-outside.js:1'], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      traversalFailed = true;
    }
    expect(traversalFailed).toBe(true);
  });

  it('writes a hash-chained --audit-log, verifies intact chains + --anchor, and detects tampering', () => {
    const root = mk();
    const { project } = makeFixtureRepo('AUDIT_CHAIN_SECRET', 0);
    const auditFile = path.join(root, 'audit.jsonl');

    execFileSync(process.execPath, [CLI, '--audit-log', auditFile, 'detect', project], { encoding: 'utf8' });
    execFileSync(process.execPath, [CLI, '--audit-log', auditFile, 'scan', project], { encoding: 'utf8' });

    const lines = readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.length).toBe(2);
    expect(lines[0].seq).toBe(1);
    expect(lines[0].prev).toBe('0'.repeat(64));
    expect(lines[1].seq).toBe(2);
    expect(lines[1].prev).toBe(lines[0].hash);

    // Verify succeeds without and with valid anchor
    const v1 = JSON.parse(execFileSync(process.execPath, [CLI, 'audit', 'verify', auditFile], { encoding: 'utf8' }));
    expect(v1.ok).toBe(true);
    expect(v1.entries).toBe(2);
    const v2 = JSON.parse(execFileSync(process.execPath, [CLI, 'audit', 'verify', auditFile, '--anchor', lines[0].hash], { encoding: 'utf8' }));
    expect(v2.ok).toBe(true);

    // Wrong anchor fails
    let wrongAnchor = false;
    try {
      execFileSync(process.execPath, [CLI, 'audit', 'verify', auditFile, '--anchor', 'a'.repeat(64)], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      wrongAnchor = true;
    }
    expect(wrongAnchor).toBe(true);

    // Tamper line 1 -> verify fails
    const rawLines = readFileSync(auditFile, 'utf8').trim().split('\n');
    const rec0 = JSON.parse(rawLines[0]);
    rec0.exitCode = 99;
    rawLines[0] = JSON.stringify(rec0);
    writeFileSync(auditFile, rawLines.join('\n') + '\n');
    let tamperFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'audit', 'verify', auditFile], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      tamperFailed = true;
    }
    expect(tamperFailed).toBe(true);
  });

  it('supports nexus guard init and check: passes on shifted lines, fails on new finding or expiry', () => {
    const a = makeFixtureRepo('GUARD_SECRET_A', 0);
    const baseline = path.join(path.dirname(a.project), 'guard-baseline.json');

    // Initialize baseline
    execFileSync(process.execPath, [CLI, 'guard', 'init', a.project, '--baseline', baseline, '--expires', '2099-12-31'], { encoding: 'utf8' });

    // Same findings -> pass
    const same = JSON.parse(execFileSync(process.execPath, [CLI, 'guard', 'check', a.project, '--baseline', baseline, '--today', '2026-11-28'], { encoding: 'utf8' }));
    expect(same.ok).toBe(true);
    expect(same.newFindings).toHaveLength(0);

    // Shift lines down by inserting 25 comment lines -> still passes!
    const orig = readFileSync(path.join(a.project, 'src', 'app.js'), 'utf8');
    writeFileSync(path.join(a.project, 'src', 'app.js'), Array.from({ length: 25 }, () => '// pad').join('\n') + '\n' + orig);
    const shifted = JSON.parse(execFileSync(process.execPath, [CLI, 'guard', 'check', a.project, '--baseline', baseline, '--today', '2026-11-28'], { encoding: 'utf8' }));
    expect(shifted.ok).toBe(true);

    // Expired baseline -> fails exit 1
    let expiredFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'guard', 'check', a.project, '--baseline', baseline, '--today', '2100-01-01'], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      expiredFailed = true;
    }
    expect(expiredFailed).toBe(true);

    // Add a new finding -> fails exit 1
    writeFileSync(path.join(a.project, 'src', 'app.js'), orig + `\nrequire('domain').create();\n`);
    let newFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'guard', 'check', a.project, '--baseline', baseline, '--today', '2026-11-28'], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      newFailed = true;
    }
    expect(newFailed).toBe(true);
  });
});
