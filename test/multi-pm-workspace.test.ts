import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyseLockfile } from '../src/commands/deps.js';
import { buildSbomResult } from '../src/commands/sbom.js';
import { bumpRuntime } from '../src/commands/bump-runtime.js';
import { makeDir, makeRepo } from './helpers.js';

const CLI = path.resolve(import.meta.dirname, '..', 'dist', 'cli', 'index.js');

describe('Step 8: Multi-PM lockfiles (M042), Monorepo workspaces (M045), runtime-map (M085), and T176 selectors', () => {
  it('M042: reads yarn.lock (v1 & berry) and pnpm-lock.yaml cleanly in deps & sbom', () => {
    const yarnV1 = [
      '# yarn lockfile v1',
      '',
      'bcrypt@^5.0.0:',
      '  version "5.1.1"',
      '  integrity sha512-AAAA',
      '',
      'lodash@^4.17.21:',
      '  version "4.17.21"',
      '  integrity sha512-BBBB',
      '',
    ].join('\n');
    const yarnDir = makeDir({
      'package.json': JSON.stringify({ name: 'y-svc', dependencies: { lodash: '^4.17.21' } }),
      'yarn.lock': yarnV1,
    });
    const yDeps = analyseLockfile(yarnDir, 24);
    expect(yDeps.packageCount).toBe(2);
    expect(yDeps.directCount).toBe(1);
    expect(yDeps.nativeHints).toEqual(['bcrypt']);
    expect(yDeps.partial).toBe(true);
    expect(yDeps.files[0]?.file).toBe('yarn.lock');

    const ySbom = buildSbomResult(yarnDir);
    expect(ySbom.partial).toBe(true);
    expect(ySbom.doc.components.map((c) => c.purl)).toEqual(['pkg:npm/bcrypt@5.1.1', 'pkg:npm/lodash@4.17.21']);

    const pnpmLock = [
      "lockfileVersion: '9.0'",
      'importers:',
      '  .:',
      '    dependencies:',
      '      lodash:',
      '        specifier: ^4.17.21',
      '        version: 4.17.21',
      'packages:',
      '  lodash@4.17.21:',
      '    engines: { node: ">=18" }',
      '  legacy-pkg@1.2.3:',
      '    engines: { node: "<18" }',
      '    hasBin: true',
    ].join('\n');
    const pnpmDir = makeDir({
      'package.json': JSON.stringify({ name: 'p-svc', dependencies: { lodash: '^4.17.21' } }),
      'pnpm-lock.yaml': pnpmLock,
    });
    const pDeps = analyseLockfile(pnpmDir, 24);
    expect(pDeps.packageCount).toBe(2);
    expect(pDeps.directCount).toBe(1);
    expect(pDeps.transitiveCount).toBe(1);
    expect(pDeps.incompatibleEngines).toEqual([{ name: 'legacy-pkg', version: '1.2.3', enginesNode: '<18' }]);
    expect(pDeps.files[0]?.file).toBe('pnpm-lock.yaml');

    const pSbom = buildSbomResult(pnpmDir);
    expect(pSbom.doc.components.map((c) => c.name)).toEqual(['legacy-pkg', 'lodash']);
  });

  it('M045: discovers npm/yarn/pnpm workspaces and rolls up worst-case verdict', () => {
    const dir = makeDir({
      'package.json': JSON.stringify({
        name: 'monorepo-root',
        private: true,
        workspaces: ['packages/*', '!packages/ignored'],
      }),
      'packages/clean-lib/package.json': JSON.stringify({ name: '@mono/clean-lib', version: '1.0.0', engines: { node: '>=20' } }),
      'packages/clean-lib/index.js': 'exports.ok = () => 1;\n',
      'packages/legacy-api/package.json': JSON.stringify({ name: '@mono/legacy-api', version: '1.0.0', engines: { node: '16' } }),
      'packages/legacy-api/index.js': "const url = require('url'); exports.p = (s) => url.parse(s);\n",
      'packages/ignored/package.json': JSON.stringify({ name: '@mono/ignored', version: '1.0.0' }),
    });
    const out = execFileSync(process.execPath, [CLI, 'workspace', dir], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    expect(parsed.members.map((m: any) => m.name)).toEqual(['@mono/clean-lib', '@mono/legacy-api']);
    expect(parsed.members.find((m: any) => m.name === '@mono/legacy-api').mustFixCount + parsed.members.find((m: any) => m.name === '@mono/legacy-api').totalFindings).toBeGreaterThan(0);
    expect(parsed.verdict).not.toBe('CLEAN');
  });

  it('M085: nexus runtime-map aggregates all runtime selectors and flags drift against target 24', () => {
    const dir = makeDir({
      'package.json': JSON.stringify({
        name: 'runtime-svc',
        packageManager: 'pnpm@9.1.0',
        engines: { node: '24' },
        volta: { node: '18.19.0' },
        devEngines: { runtime: { name: 'node', version: '20.x' } },
      }),
      '.nvmrc': '24\n',
      '.mise.toml': '[tools]\nnode = "18"\n',
      Dockerfile: 'FROM node:24-alpine\n',
      '.gitlab-ci.yml': 'image: node:16-alpine\n',
    });
    const out = execFileSync(process.execPath, [CLI, 'runtime-map', dir, '--target', '24'], { encoding: 'utf8' });
    const map = JSON.parse(out);
    expect(map.target).toBe(24);
    expect(map.aligned).toBe(false);
    const kinds = map.selectors.map((s: any) => s.selector);
    expect(kinds).toContain('engines.node');
    expect(kinds).toContain('volta.node');
    expect(kinds).toContain('devEngines.runtime');
    expect(kinds).toContain('.nvmrc');
    expect(kinds).toContain('.mise.toml');
    expect(kinds).toContain('Dockerfile');
    expect(kinds).toContain('.gitlab-ci.yml');
    expect(map.driftedCount).toBeGreaterThanOrEqual(4);
  });

  it('T176: bump-runtime upgrades volta.node, devEngines.runtime, .mise.toml, and .n-node-version safely', async () => {
    const dir = makeRepo({
      'package.json': JSON.stringify({
        name: 't176-svc',
        engines: { node: '>=18' },
        volta: { node: '18.19.0' },
        devEngines: { runtime: { name: 'node', version: '>=18' } },
      }, null, 2) + '\n',
      '.mise.toml': '[tools]\nnode = "18"\npython = "3.11"\n',
      '.n-node-version': '18\n',
    });
    const dry = await bumpRuntime(dir, { write: false, pin: '24.22.3' });
    expect(dry.totalEdits).toBe(5); // engines.node, volta.node, devEngines.runtime, .mise.toml, .n-node-version

    const wrote = await bumpRuntime(dir, { write: true, pin: '24.22.3' });
    expect(wrote.errors).toEqual([]);
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    expect(pkg.engines.node).toBe('>=24');
    expect(pkg.volta.node).toBe('24.22.3');
    expect(pkg.devEngines.runtime.version).toBe('>=24');
    expect(readFileSync(path.join(dir, '.mise.toml'), 'utf8')).toBe('[tools]\nnode = "24"\npython = "3.11"\n');
    expect(readFileSync(path.join(dir, '.n-node-version'), 'utf8')).toBe('24\n');
  });
});
