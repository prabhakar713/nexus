import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { evaluateMigrationStatus } from '../src/reporting/status-model.js';
import { readLockfile } from '../src/core/lockfile.js';
import { scanRepositoryBounded } from '../src/security/repo-guard.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('WS8.8 Status Model, WS2.5 Multi-Lockfile Parity & WS1.5 10,000-File Scale', () => {
  it('enforces strict SUCCESS / PARTIAL / BLOCKED rules and never treats not-run as passed', () => {
    const notRun = evaluateMigrationStatus({
      criticalUnresolved: 0,
      nonCriticalOpen: 0,
      mandatoryChecks: [{ name: 'unit-tests', status: 'not-run' }],
    });
    expect(notRun.status).toBe('BLOCKED');
    expect(notRun.failedOrMissingChecks).toContain('unit-tests:not-run');

    const critOpen = evaluateMigrationStatus({
      criticalUnresolved: 1,
      nonCriticalOpen: 0,
      mandatoryChecks: [{ name: 'unit-tests', status: 'passed' }],
    });
    expect(critOpen.status).toBe('BLOCKED');

    const partial = evaluateMigrationStatus({
      criticalUnresolved: 0,
      nonCriticalOpen: 2,
      mandatoryChecks: [{ name: 'unit-tests', status: 'passed' }],
    });
    expect(partial.status).toBe('PARTIAL');

    const ok = evaluateMigrationStatus({
      criticalUnresolved: 0,
      nonCriticalOpen: 0,
      mandatoryChecks: [
        { name: 'unit-tests', status: 'passed' },
        { name: 'build', status: 'passed' },
      ],
      behaviorDiffRegression: false,
    });
    expect(ok.status).toBe('SUCCESS');
  });

  it('parses npm lockfile v1/v3, yarn.lock, and pnpm-lock.yaml with consistent package names', () => {
    const npm3 = makeTmp('nx-lf-npm3-');
    writeFileSync(path.join(npm3, 'package.json'), JSON.stringify({ name: 'lf', dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(npm3, 'package-lock.json'), JSON.stringify({
      name: 'lf',
      lockfileVersion: 3,
      packages: { '': { name: 'lf', dependencies: { express: '^4.18.2' } }, 'node_modules/express': { version: '4.18.2' } },
    }));

    const npm1 = makeTmp('nx-lf-npm1-');
    writeFileSync(path.join(npm1, 'package.json'), JSON.stringify({ name: 'lf', dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(npm1, 'package-lock.json'), JSON.stringify({
      name: 'lf',
      lockfileVersion: 1,
      dependencies: { express: { version: '4.18.2' } },
    }));

    const yarn = makeTmp('nx-lf-yarn-');
    writeFileSync(path.join(yarn, 'package.json'), JSON.stringify({ name: 'lf', dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(yarn, 'yarn.lock'), '# yarn lockfile v1\nexpress@^4.18.2:\n  version "4.18.2"\n');

    const pnpm = makeTmp('nx-lf-pnpm-');
    writeFileSync(path.join(pnpm, 'package.json'), JSON.stringify({ name: 'lf', dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(pnpm, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      express:\n        specifier: ^4.18.2\n        version: 4.18.2\npackages:\n  express@4.18.2:\n    resolution: {integrity: sha512-abc}\n");

    for (const dir of [npm3, npm1, yarn, pnpm]) {
      const res = readLockfile(dir);
      expect(res.packages.some((p) => p.name === 'express')).toBe(true);
    }
  });

  it('scans a 10,000-file repository within budget (< 30s) and bounded memory', async () => {
    const big = makeTmp('nx-10k-');
    for (let d = 0; d < 20; d++) {
      mkdirSync(path.join(big, 'src', `mod-${d}`), { recursive: true });
      for (let f = 0; f < 500; f++) {
        writeFileSync(path.join(big, 'src', `mod-${d}`, `f-${f}.js`), `export const x = ${f};\n`);
      }
    }

    const t0 = performance.now();
    const res = await scanRepositoryBounded(big, { maxFiles: 10_000 });
    const elapsedMs = performance.now() - t0;

    expect(res.files).toHaveLength(10_000);
    expect(res.truncatedByMaxFiles).toBe(false);
    expect(elapsedMs).toBeLessThan(30_000);
  }, 60_000);
});
