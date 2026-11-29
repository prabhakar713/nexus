import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

describe('Phase 17: Release Engineering & Quality Gates', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p17-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('PLT-01 regression: nexus scan <dir> --json succeeds without unknown-option error', () => {
    const appDir = makeTmp();
    writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'p17-scan-test', version: '1.0.0' }));
    writeFileSync(path.join(appDir, 'index.js'), 'console.log("ok");\n');

    const cli = path.resolve(process.cwd(), 'dist', 'cli', 'index.js');
    const out = execFileSync(process.execPath, [cli, 'scan', appDir, '--json'], { encoding: 'utf8' });
    const parsed = JSON.parse(out) as { files: string[]; fileStatus: unknown[] };
    expect(Array.isArray(parsed.files)).toBe(true);
    expect(Array.isArray(parsed.fileStatus)).toBe(true);
  });

  it('validates package.json release metadata, exports, bin, and release:gate script', () => {
    const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      name: string;
      version: string;
      license: string;
      bin: Record<string, string>;
      exports: Record<string, unknown>;
      scripts: Record<string, string>;
      engines: { node: string };
    };
    expect(pkg.name).toBe('enbd-nexus');
    expect(pkg.license).toBe('ISC');
    expect(pkg.bin.nexus).toBe('dist/cli/index.js');
    expect(pkg.exports['.']).toBeDefined();
    expect(pkg.exports['./sdk']).toBeDefined();
    expect(pkg.exports['./plugins']).toBeDefined();
    expect(pkg.scripts['release:gate']).toBe('node scripts/release-gate.mjs');
    expect(pkg.engines.node).toContain('22.12');
    expect(existsSync(path.resolve(process.cwd(), 'scripts', 'release-gate.mjs'))).toBe(true);
    expect(existsSync(path.resolve(process.cwd(), '.github', 'workflows', 'release.yml'))).toBe(true);
  });
});
