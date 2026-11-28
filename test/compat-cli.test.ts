/**
 * CLI tests for `nexus compat` sub-commands:
 *   - nexus compat scan [dir] --from <n> --to <m> [--json] [--kb-only]
 *   - nexus compat explain <id>
 *   - nexus compat plan [dir] --from <n> --to <m> [--json]
 *   - nexus compat report [dir] --from <n> --to <m> --format <json|md>
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

const CLI_PATH = path.resolve('dist/cli/index.js');

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err: unknown) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? 2,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

function makeCleanFixture(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-compat-cli-'));
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'clean-cli-fixture', version: '1.0.0', engines: { node: '>=18' } }, null, 2),
    'utf8',
  );
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'index.js'), 'export const ok = true;\n', 'utf8');
  return dir;
}

describe('nexus compat CLI', () => {
  it('nexus compat scan --from 18 --to 24 --kb-only --json returns valid JSON with schema === 1', () => {
    const dir = makeCleanFixture();
    const res = runCli(['compat', 'scan', dir, '--from', '18', '--to', '24', '--kb-only', '--json']);
    // kb-only still includes project-level High rules, so exitCode can be 0 or 1
    expect([0, 1]).toContain(res.status);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.schema).toBe(1);
    expect(parsed.fromMajor).toBe(18);
    expect(parsed.toMajor).toBe(24);
    expect(Array.isArray(parsed.rules)).toBe(true);
    expect(Array.isArray(parsed.findings)).toBe(true);
  });

  it('nexus compat explain KB-001 outputs HTTP title and source URL with exit 0', () => {
    const res = runCli(['compat', 'explain', 'KB-001']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('HTTP');
    expect(res.stdout).toContain('https://');
  });

  it('nexus compat explain KB-9999 exits with code 2', () => {
    const res = runCli(['compat', 'explain', 'KB-9999']);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('not found');
  });

  it('nexus compat plan --from 18 --to 24 exits 0 and prints migration plan', () => {
    const dir = makeCleanFixture();
    const res = runCli(['compat', 'plan', dir, '--from', '18', '--to', '24']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('NEXUS Migration Plan');
    expect(res.stdout).toContain('Node 18 → 24');
  });

  it('nexus compat report --from 18 --to 24 --kb-only --format json exits 0 and outputs JSON', () => {
    const dir = makeCleanFixture();
    const res = runCli(['compat', 'report', dir, '--from', '18', '--to', '24', '--kb-only', '--format', 'json']);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.schema).toBe(1);
    expect(parsed.fromMajor).toBe(18);
    expect(parsed.toMajor).toBe(24);
  });

  it('nexus compat report --format md --out writes markdown file', () => {
    const dir = makeCleanFixture();
    const outFile = path.join(dir, 'compat-report.md');
    const res = runCli(['compat', 'report', dir, '--from', '18', '--to', '24', '--kb-only', '--format', 'md', '--out', outFile]);
    expect(res.status).toBe(0);
    expect(existsSync(outFile)).toBe(true);
    const content = readFileSync(outFile, 'utf8');
    expect(content).toContain('# NEXUS Compatibility Report');
  });
});
