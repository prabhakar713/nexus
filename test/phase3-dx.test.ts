import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hopEnds, buildHops } from '../src/upgrade/hops.js';
import { buildSbomResult } from '../src/commands/sbom.js';
import { main } from '../src/cli/index.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 3 DX, Node 26 Target & Lockfile Parity', () => {
  it('DX-2: prints guided next steps and exits 0 when invoked with no arguments', async () => {
    let captured = '';
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      await main(['node', 'nexus']);
      expect(process.exitCode).toBe(0);
      expect(captured).toContain('Guided Next Steps:');
      expect(captured).toContain('nexus scan .');
    } finally {
      process.stdout.write = origWrite;
    }
  });

  it('TARGET-1: hopEnds and buildHops support configurable Node 26 target and extension enum includes 26', () => {
    expect(hopEnds(18, 26)).toEqual([20, 22, 24, 26]);
    const hops = buildHops(20, 'stepwise', {}, 26);
    expect(hops.map((h) => [h.from, h.to])).toEqual([[20, 22], [22, 24], [24, 26]]);

    const pkg = JSON.parse(readFileSync(path.resolve('vscode-extension', 'package.json'), 'utf8'));
    expect(pkg.contributes.configuration.properties['nexus.targetMajor'].enum).toContain('26');
  });

  it('PM-1: buildSbomResult extracts CycloneDX components from pnpm-lock.yaml and yarn.lock', () => {
    const pnpmDir = mkdtempSync(path.join(tmpdir(), 'nexus-sbom-pnpm-'));
    temps.push(pnpmDir);
    writeFileSync(path.join(pnpmDir, 'package.json'), JSON.stringify({ name: 'pnpm-app', version: '1.0.0' }));
    writeFileSync(
      path.join(pnpmDir, 'pnpm-lock.yaml'),
      "lockfileVersion: '9.0'\npackages:\n  lodash@4.17.21:\n    resolution: {integrity: sha512-v2kDE==}\n",
    );
    const pnpmSbom = buildSbomResult(pnpmDir);
    expect(pnpmSbom.doc.components.some((c) => c.name === 'lodash' && c.version === '4.17.21')).toBe(true);
    expect(pnpmSbom.doc.metadata.properties.some((p) => p.name === 'nexus:lockfile' && p.value === 'pnpm-lock.yaml')).toBe(true);

    const yarnDir = mkdtempSync(path.join(tmpdir(), 'nexus-sbom-yarn-'));
    temps.push(yarnDir);
    writeFileSync(path.join(yarnDir, 'package.json'), JSON.stringify({ name: 'yarn-app', version: '1.0.0' }));
    writeFileSync(
      path.join(yarnDir, 'yarn.lock'),
      '# yarn lockfile v1\n\nlodash@^4.17.21:\n  version "4.17.21"\n',
    );
    const yarnSbom = buildSbomResult(yarnDir);
    expect(yarnSbom.doc.components.some((c) => c.name === 'lodash' && c.version === '4.17.21')).toBe(true);
    expect(yarnSbom.doc.metadata.properties.some((p) => p.name === 'nexus:lockfile' && p.value === 'yarn.lock')).toBe(true);
  });
});
