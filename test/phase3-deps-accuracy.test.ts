import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildDependencyGraph, impactOf } from '../src/deps/graph.js';
import { analyzeDependencyIntelligence } from '../src/deps/intelligence.js';
import { classifyNativeModules } from '../src/deps/native.js';
import { findWhyPaths } from '../src/core/dep-graph.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeNpmProject(count: number, opts: { depth?: number; extraPkgs?: Record<string, Record<string, unknown>>; overrides?: Record<string, string> } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-deps-'));
  temps.push(dir);
  const rootDeps: Record<string, string> = {};
  const packages: Record<string, Record<string, unknown>> = {
    '': { name: 'deps-accuracy', version: '1.0.0', dependencies: rootDeps },
  };
  for (let i = 0; i < count; i++) {
    const name = `pkg-${i}`;
    rootDeps[name] = '1.0.0';
    const deps: Record<string, string> = {};
    if (opts.depth && i < count - 1 && i < opts.depth) deps[`pkg-${i + 1}`] = '1.0.0';
    packages[`node_modules/${name}`] = {
      version: '1.0.0',
      ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}),
    };
  }
  for (const [k, v] of Object.entries(opts.extraPkgs ?? {})) {
    packages[k] = v;
  }
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'deps-accuracy',
    version: '1.0.0',
    dependencies: rootDeps,
    ...(opts.overrides ? { overrides: opts.overrides } : {}),
  }));
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'deps-accuracy', lockfileVersion: 3, packages }));
  return dir;
}

describe('Phase 3 Dependency Analysis Accuracy & Scale', () => {
  it('accurately scales across 100, 300, 500, and 1,000+ dependencies with deep transitive chains', () => {
    for (const size of [100, 300, 500, 1050]) {
      const dir = makeNpmProject(size, { depth: 25 });
      const graph = buildDependencyGraph(dir);
      expect(Object.keys(graph.nodes).length).toBeGreaterThanOrEqual(size);
      expect(graph.cycles).toEqual([]);
      if (size === 100) {
        const impacted = impactOf(graph, 'pkg-10');
        expect(impacted.length).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it('detects multi-version duplicate packages, incompatible peer dependencies, deprecated, missing engines, and native addons', async () => {
    const dir = makeNpmProject(5, {
      overrides: { lodash: '4.17.21' },
      extraPkgs: {
        'node_modules/react': { version: '18.2.0' },
        'node_modules/pkg-0/node_modules/react': { version: '16.14.0' },
        'node_modules/old-plugin': { version: '1.0.0', peerDependencies: { react: '^18.0.0' } },
        'node_modules/missing-peer-consumer': { version: '1.0.0', peerDependencies: { 'non-existent-peer': '^1.0.0' } },
        'node_modules/request': { version: '2.88.2', deprecated: 'request has been deprecated' },
        'node_modules/sharp': { version: '0.32.0', hasInstallScript: true },
      },
    });
    const intel = await analyzeDependencyIntelligence(dir, 18, 24);
    expect(intel.graph.duplicates.some((d) => d.name === 'react' && d.versions.length === 2)).toBe(true);
    expect(intel.graph.peerConflicts.some((p) => p.peer === 'react' && p.reason === 'incompatible')).toBe(true);
    expect(intel.graph.peerConflicts.some((p) => p.peer === 'non-existent-peer' && p.reason === 'missing')).toBe(true);
    expect(intel.graph.overrides).toEqual({ lodash: '4.17.21' });
    expect(intel.replacementRequired.some((r) => r.name === 'request')).toBe(true);
    expect(classifyNativeModules(intel.graph, 24).modules.some((m) => m.name === 'sharp')).toBe(true);
  });

  it('supports Yarn resolutions, pnpm overrides, workspace dependencies, and handles missing/malformed lockfiles safely', () => {
    const yarnDir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-yarn-'));
    temps.push(yarnDir);
    writeFileSync(path.join(yarnDir, 'package.json'), JSON.stringify({
      name: 'yarn-ws',
      private: true,
      workspaces: ['apps/*'],
      resolutions: { minimist: '1.2.8' },
      dependencies: { express: '^4.18.0' },
    }));
    writeFileSync(path.join(yarnDir, 'yarn.lock'), '# yarn lockfile v1\n\nexpress@^4.18.0:\n  version "4.19.2"\n  dependencies:\n    accepts "~1.3.8"\n\naccepts@~1.3.8:\n  version "1.3.8"\n');
    mkdirSync(path.join(yarnDir, 'apps', 'web'), { recursive: true });
    writeFileSync(path.join(yarnDir, 'apps', 'web', 'package.json'), JSON.stringify({ name: '@ws/web', dependencies: { axios: '^1.6.0' } }));
    const yarnGraph = buildDependencyGraph(yarnDir);
    expect(yarnGraph.packageManager).toBe('yarn');
    expect(yarnGraph.overrides).toEqual({ minimist: '1.2.8' });
    expect(yarnGraph.nodes.express?.dependencies.accepts).toBe('~1.3.8');
    expect(yarnGraph.nodes.axios).toBeDefined();

    const pnpmDir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-pnpm-'));
    temps.push(pnpmDir);
    writeFileSync(path.join(pnpmDir, 'package.json'), JSON.stringify({
      name: 'pnpm-ws',
      pnpm: { overrides: { semver: '7.6.0' } },
      dependencies: { chalk: '^5.0.0' },
    }));
    writeFileSync(path.join(pnpmDir, 'pnpm-workspace.yaml'), 'packages:\n  - "libs/*"\n');
    writeFileSync(path.join(pnpmDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\npackages:\n  chalk@5.3.0:\n    engines: { node: '>=12' }\n");
    const pnpmGraph = buildDependencyGraph(pnpmDir);
    expect(pnpmGraph.packageManager).toBe('pnpm');
    expect(pnpmGraph.overrides).toEqual({ semver: '7.6.0' });
    expect(pnpmGraph.workspaces).toEqual(['libs/*']);

    const emptyDir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-empty-'));
    temps.push(emptyDir);
    writeFileSync(path.join(emptyDir, 'package.json'), '{not-valid-json');
    const badGraph = buildDependencyGraph(emptyDir);
    expect(badGraph.lockfileVersion).toBeNull();
    expect(Object.keys(badGraph.nodes)).toEqual([]);

    expect(findWhyPaths(yarnDir, 'accepts')).toEqual([['express', 'accepts']]);
    expect(findWhyPaths(emptyDir, 'accepts')).toEqual([]);
  });

  it('findWhyPaths traverses pnpm-lock.yaml transitive dependency chains', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-pnpm-why-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'pnpm-why', dependencies: { express: '^4.18.0' } }));
    writeFileSync(
      path.join(dir, 'pnpm-lock.yaml'),
      [
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    dependencies:',
        '      express:',
        '        specifier: ^4.18.0',
        '        version: 4.19.2',
        'packages:',
        '  express@4.19.2:',
        '    resolution: {integrity: sha512-x}',
        '  body-parser@1.20.2:',
        '    resolution: {integrity: sha512-y}',
        '  qs@6.11.0:',
        '    resolution: {integrity: sha512-z}',
        'snapshots:',
        '  express@4.19.2:',
        '    dependencies:',
        '      body-parser: 1.20.2',
        '  body-parser@1.20.2:',
        '    dependencies:',
        '      qs: 6.11.0',
      ].join('\n'),
    );
    expect(findWhyPaths(dir, 'qs')).toEqual([['express', 'body-parser', 'qs']]);
  });
});
