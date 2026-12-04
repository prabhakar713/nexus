import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CLI_BIN = path.join(ROOT, 'dist', 'cli', 'index.js');

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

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

describe('WS0.1 CLI, JSON Schema & Package Export Contracts', () => {
  it('exposes built dist/api/index.d.ts and all documented package.json exports', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      exports: Record<string, unknown>;
    };
    expect(Object.keys(pkg.exports)).toEqual(['.', './api', './sdk', './plugins']);
    expect(existsSync(path.join(ROOT, 'dist', 'api', 'index.d.ts'))).toBe(true);
    expect(existsSync(CLI_BIN)).toBe(true);
  });

  it('preserves core CLI command list and exit codes', () => {
    const help = runBuiltCli(['--help']);
    expect(help.exitCode).toBe(0);
    for (const cmd of ['scan', 'analyze', 'migrate', 'detect', 'plan', 'run', 'report', 'deps', 'validate', 'intelligence-report', 'tech-stack', 'governance-check', 'plugins']) {
      expect(help.stdout).toContain(cmd);
    }
  });

  it('preserves JSON output contracts for detect, inventory, deps, deps-graph, and plan', () => {
    const dir = makeTmp('nx-contract-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'contract-svc',
      engines: { node: '18' },
      dependencies: { express: '^4.18.2' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'contract-svc',
      lockfileVersion: 3,
      packages: {
        '': { name: 'contract-svc', dependencies: { express: '^4.18.2' } },
        'node_modules/express': { version: '4.18.2', engines: { node: '>= 0.10.0' } },
      },
    }));
    writeFileSync(path.join(dir, 'index.js'), 'export const ok = true;\n');

    const det = runBuiltCli(['detect', dir, '--format', 'json']);
    expect(det.exitCode).toBe(0);
    const detJson = JSON.parse(det.stdout) as Record<string, unknown>;
    expect(detJson).toHaveProperty('filesScanned');
    expect(detJson).toHaveProperty('findings');
    expect(detJson).toHaveProperty('verdict');

    const inv = runBuiltCli(['inventory', dir, '--format', 'json']);
    expect(inv.exitCode).toBe(0);
    expect(JSON.parse(inv.stdout)).toHaveProperty('schema');

    const deps = runBuiltCli(['deps', dir, '--target', '24']);
    expect(deps.exitCode).toBe(0);
    expect(JSON.parse(deps.stdout)).toHaveProperty('packageCount');

    const graph = runBuiltCli(['deps-graph', dir, '--json']);
    expect(graph.exitCode).toBe(0);
    expect(JSON.parse(graph.stdout)).toHaveProperty('nodes');

    const plan = runBuiltCli(['plan', '--from', '18', '--to', '24']);
    expect(plan.exitCode).toBe(0);
    expect(JSON.parse(plan.stdout)).toHaveProperty('entries');
  }, 30_000);
});
