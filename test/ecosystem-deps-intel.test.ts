import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  analyzeEcosystemDependencies,
  validateRegistryUrl,
  type RegistryMetadataProvider,
} from '../src/deps/ecosystem-intel.js';
import { runCli } from './cli-harness.js';
import { registerDepsEngine } from '../src/cli/register-deps-engine.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Ecosystem Dependency Intelligence Engine (Task 6)', () => {
  it('evaluates Node 14..24 compatibility separately, flags transitive paths, native addons, peer conflicts, and unknown metadata', async () => {
    const dir = makeTmp('nx-eco-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'eco-app',
      dependencies: { express: '^4.18.0', 'unlisted-pkg': '1.0.0', bcrypt: '5.1.0', 'old-peer-user': '1.0.0' },
      devDependencies: { vitest: '^2.0.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'eco-app',
      lockfileVersion: 3,
      packages: {
        '': { name: 'eco-app', dependencies: { express: '^4.18.0', 'unlisted-pkg': '1.0.0', bcrypt: '5.1.0', 'old-peer-user': '1.0.0' } },
        'node_modules/express': { version: '4.19.2', engines: { node: '>= 0.10.0' }, dependencies: { 'legacy-trans': '1.0.0' } },
        'node_modules/legacy-trans': { version: '1.0.0', engines: { node: '>=14 <=20' } },
        'node_modules/unlisted-pkg': { version: '1.0.0' },
        'node_modules/bcrypt': { version: '5.1.0', hasInstallScript: true },
        'node_modules/old-peer-user': { version: '1.0.0', peerDependencies: { express: '^5.0.0' } },
      },
    }));

    const rep = await analyzeEcosystemDependencies(dir, { fromMajor: 14, targetMajor: 24 });
    expect(rep.offlineMode).toBe(true);

    const legacyTrans = rep.packages.find((p) => p.name === 'legacy-trans');
    expect(legacyTrans?.nodeMatrix[18]).toBe('verified-compatible');
    expect(legacyTrans?.nodeMatrix[20]).toBe('verified-compatible');
    expect(legacyTrans?.nodeMatrix[22]).toBe('incompatible');
    expect(legacyTrans?.nodeMatrix[24]).toBe('incompatible');
    expect(legacyTrans?.category).toBe('runtime-compat-required');
    expect(legacyTrans?.introducedByPaths).toEqual([['express', 'legacy-trans']]);

    const unlisted = rep.packages.find((p) => p.name === 'unlisted-pkg');
    expect(unlisted?.targetNodeCompat).toBe('unknown');
    expect(unlisted?.category).toBe('unknown-compatibility');

    const bcrypt = rep.packages.find((p) => p.name === 'bcrypt');
    expect(bcrypt?.nativeAddonRisk?.abiKind).toBe('napi');

    expect(rep.lockfileHealth.consistent).toBe(false);
    expect(rep.lockfileHealth.peerConflicts.length).toBeGreaterThan(0);
  });

  it('uses optional RegistryMetadataProvider to pick lowest compatible version rather than latest blindly', async () => {
    const dir = makeTmp('nx-eco-reg-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'reg-app', dependencies: { foo: '1.0.0' } }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'reg-app',
      lockfileVersion: 3,
      packages: {
        '': { name: 'reg-app', dependencies: { foo: '1.0.0' } },
        'node_modules/foo': { version: '1.0.0', engines: { node: '>=14 <=18' } },
      },
    }));

    const mockRegistry: RegistryMetadataProvider = {
      async getPackageMetadata(name) {
        if (name !== 'foo') return null;
        return {
          name: 'foo',
          latestVersion: '3.0.0',
          latestStableVersion: '3.0.0',
          availableVersions: ['1.0.0', '2.1.0', '3.0.0'],
          distTags: { latest: '3.0.0' },
          enginesByVersion: { '1.0.0': '>=14 <=18', '2.1.0': '>=18 <=24', '3.0.0': '>=24' },
          deprecatedByVersion: { '1.0.0': null, '2.1.0': null, '3.0.0': null },
          peerDependenciesByVersion: { '1.0.0': {}, '2.1.0': {}, '3.0.0': {} },
          license: 'MIT',
          repositoryUrl: null,
        };
      },
    };

    const rep = await analyzeEcosystemDependencies(dir, {
      fromMajor: 18,
      targetMajor: 22,
      registryProvider: mockRegistry,
    });
    const foo = rep.packages.find((p) => p.name === 'foo');
    expect(foo?.latestVersion).toBe('3.0.0');
    expect(foo?.recommendedVersion).toBe('2.1.0');
    expect(rep.offlineMode).toBe(false);
  });

  it('validates registry URLs strictly (HTTPS only, no embedded credentials) and handles yarn/pnpm/malformed lockfiles', async () => {
    expect(() => validateRegistryUrl('http://registry.npmjs.org')).toThrow(/HTTPS/);
    expect(() => validateRegistryUrl('https://user:pass@registry.npmjs.org')).toThrow(/credentials/);
    expect(validateRegistryUrl('https://registry.npmjs.org').protocol).toBe('https:');

    const pnpmDir = makeTmp('nx-eco-pnpm-');
    writeFileSync(path.join(pnpmDir, 'package.json'), JSON.stringify({ name: 'pnpm-app', dependencies: { chalk: '5.3.0' } }));
    writeFileSync(path.join(pnpmDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\npackages:\n  chalk@5.3.0:\n    engines: { node: '>=12' }\n");
    const pnpmRep = await analyzeEcosystemDependencies(pnpmDir, { fromMajor: 18, targetMajor: 24 });
    expect(pnpmRep.lockfileHealth.packageManager).toBe('pnpm');

    const badDir = makeTmp('nx-eco-bad-');
    writeFileSync(path.join(badDir, 'package.json'), '{bad');
    const badRep = await analyzeEcosystemDependencies(badDir, { fromMajor: 18, targetMajor: 24 });
    expect(badRep.summary.totalPackages).toBe(0);

    const cli = await runCli(registerDepsEngine, ['deps-ecosystem', pnpmDir, '--from', '18', '--to', '24', '--json']);
    expect([0, 1]).toContain(cli.exitCode);
    expect(JSON.parse(cli.stdout).schema).toBe(1);
  });
});
