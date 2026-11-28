import { describe, it, expect } from 'vitest';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CHECK_DEFS, SELFTEST_CODES } from '../src/selftest/types.js';
import { EXPECTED_FILE, LOCKFILE_V1_FILES, SERVICE_FILES, buildExpected, hashFixtureFolder, loadExpected } from '../src/selftest/facts.js';
import { REPO_ROOT, tempDir, walkFiles } from './phase3-helpers.js';

/**
 * T46 the embedded selftest fixture: data/selftest (copied into the bundle because make-portable copies data/) and its expected.json.
 * expected.json is regenerated FROM THE ENGINE, never typed (RISKS R-11): when a rule, recipe or the parser changes what the fixture reports, the
 * "is current" test below fails and says how to regenerate: `NEXUS_REGEN_SELFTEST=1 npx vitest run test/selftest-fixture.test.ts`.
 */
const FIXTURE = path.join(REPO_ROOT, 'data', 'selftest');

function makeCopy(label: string, files: Readonly<Record<string, string>>): string {
  const dir = tempDir('nx-selftest-gen-', label);
  for (const [to, from] of Object.entries(files)) {
    const target = path.join(dir, ...to.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(FIXTURE, ...from.split('/')), target);
  }
  return dir;
}

describe('data/selftest fixture (T46)', () => {
  it('is exactly the documented file set, in data/ (bundled) and not in fixtures/ (not bundled)', () => {
    expect(walkFiles(FIXTURE).map((f) => f.split(path.sep).join('/')).sort()).toEqual([
      '.gitattributes', 'expected.json', 'lockfile-v1/package-lock.json', 'lockfile-v1/package.json', 'package-lock.json', 'package.json', 'src/server.js',
    ]);
    expect(existsSync(path.join(REPO_ROOT, 'fixtures', 'selftest'))).toBe(false);
  });

  it('is protected from line-ending conversion (-text) and holds no CR byte, so every Windows checkout hashes the same', () => {
    expect(readFileSync(path.join(FIXTURE, '.gitattributes'), 'utf8').trim()).toBe('* -text');
    for (const f of walkFiles(FIXTURE)) expect(readFileSync(path.join(FIXTURE, f)).includes(0x0d), f).toBe(false);
  });

  it('is synthetic: no secret, no URL with credentials, no real-looking token', () => {
    for (const f of walkFiles(FIXTURE)) {
      const text = readFileSync(path.join(FIXTURE, f), 'utf8');
      expect(text, f).not.toMatch(/FAKE_|-----BEGIN|AKIA[0-9A-Z]{16}|:\/\/[^/\s:@]+:[^/\s@]+@|sha512-/);
    }
  });

  it('the service is a CommonJS Express service on lockfile v3 with the three known findings; the v1 variant is lockfileVersion 1', () => {
    const lock3 = JSON.parse(readFileSync(path.join(FIXTURE, 'package-lock.json'), 'utf8'));
    const lock1 = JSON.parse(readFileSync(path.join(FIXTURE, 'lockfile-v1', 'package-lock.json'), 'utf8'));
    expect(lock3.lockfileVersion).toBe(3);
    expect(lock1.lockfileVersion).toBe(1);
    const pkg = JSON.parse(readFileSync(path.join(FIXTURE, 'package.json'), 'utf8'));
    expect(pkg.type).toBeUndefined(); // CommonJS
    expect(Object.keys(pkg.dependencies)).toEqual(['express']);
    const e = loadExpected(FIXTURE);
    expect(e.detect.findings).toHaveLength(3);
    expect(e.run.edits).toBe(3);
    expect(e.inventory.routes).toBe(3);
    expect(e.lockfileV1).toMatchObject({ lockfileVersion: 1, partial: true });
    expect(e.lockfileV1.missing.length).toBeGreaterThan(0);
  });

  it('expected.json is current: it equals what the engine reports now (regenerate with NEXUS_REGEN_SELFTEST=1)', async () => {
    const actual = await buildExpected(FIXTURE, makeCopy);
    if (process.env.NEXUS_REGEN_SELFTEST === '1') writeFileSync(path.join(FIXTURE, EXPECTED_FILE), JSON.stringify(actual, null, 2) + '\n');
    expect(JSON.parse(readFileSync(path.join(FIXTURE, EXPECTED_FILE), 'utf8'))).toEqual(JSON.parse(JSON.stringify(actual)));
  });

  it('expected.json is written the way the generator writes it (two-space JSON, final newline)', () => {
    const text = readFileSync(path.join(FIXTURE, EXPECTED_FILE), 'utf8');
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2) + '\n');
  });

  it('expected.files holds the sha256 of every fixture file except expected.json and .gitattributes', () => {
    const e = loadExpected(FIXTURE);
    expect(e.files).toEqual(hashFixtureFolder(FIXTURE));
    expect(Object.keys(e.files).sort()).toEqual(['lockfile-v1/package-lock.json', 'lockfile-v1/package.json', 'package-lock.json', 'package.json', 'src/server.js']);
    for (const v of Object.values(e.files)) expect(v).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the files the selftest copies are all in the fixture', () => {
    for (const from of [...Object.values(SERVICE_FILES), ...Object.values(LOCKFILE_V1_FILES)]) expect(existsSync(path.join(FIXTURE, ...from.split('/'))), from).toBe(true);
  });
});

describe('the example document of fixtures/phase3/selftest (T46)', () => {
  const example = JSON.parse(readFileSync(path.join(REPO_ROOT, 'fixtures', 'phase3', 'selftest', 'selftest.expected.example.json'), 'utf8'));

  it('lists the same 24 checks (id, name, required) in the same order as the implementation', () => {
    expect(example.checks.map((c: { id: string; name: string }) => [c.id, c.name])).toEqual(CHECK_DEFS.map((d) => [d.id, d.name]));
    // the example is a bundle run, so ST-03 is required there; every other flag equals the implementation's default
    for (const c of example.checks as Array<{ id: string; required: boolean }>) expect(c.required, c.id).toBe(CHECK_DEFS.find((d) => d.id === c.id)!.required);
  });

  it('uses only codes of the fixed list and the documented top-level keys in order', () => {
    expect(Object.keys(example)).toEqual(['schema', 'kind', 'task', 'nexusVersion', 'runAt', 'facts', 'checks', 'summary', 'verdict']);
    for (const c of example.checks as Array<{ code: string | null }>) if (c.code !== null) expect(SELFTEST_CODES as readonly string[]).toContain(c.code);
  });
});
