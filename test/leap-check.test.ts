import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { leapCheck, leapForDeps, leapOptionsFromFlags } from '../src/leap/check.js';
import { createFsSpy, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_TOKEN_DO_NOT_READ, lockSecretFiles, makeServiceCopy, readFixture, seedsIn, snapshotTree, tempDir, treeChangesSince } from './phase3-helpers.js';
import { CATALOG, DEPDB, EXPECTED_ROWS, HOST, NOW, catalogFile, check, fullArgs, generatedService, jsonOf, leapCli, nodeService, readJson, writeJson } from './leap-support.js';

// T43 F3: `nexus leap check` (SPEC 3.4 to 3.8, acceptance F3-A01..A30 and A33 to A36; A31 is the `deps --leap` wiring of the integrator).

const packageNameOf = (dir: string): string => readJson(path.join(dir, 'package.json')).name;

describe('F3-A01 the full command of leap/EXPECTED.md', () => {
  it('exit 1; the five rows equal the table; summary ok 2, review 1, blocked 2; the envelope matches', async () => {
    const dir = nodeService();
    const r = await check(dir);
    expect(r.exitCode).toBe(1);
    const out = jsonOf(r);
    expect(out.dependencies).toEqual(EXPECTED_ROWS);
    expect(out.summary).toEqual({ checked: 5, direct: 4, transitive: 1, verdicts: { ok: 2, review: 1, blocked: 2, unknown: 0 } });
    expect(out).toEqual({
      schema: 1, kind: 'nexus-leap-check',
      service: { dirName: path.basename(dir), packageName: packageNameOf(dir) },
      target: 24,
      lockfile: { file: 'package-lock.json', lockfileVersion: 1, packages: 5 },
      npmrc: { present: true, location: 'project', contentRead: false },
      catalog: { file: 'leap-catalog.json', exportedAt: '2026-09-01T00:00:00Z', ageDays: 88, maxAgeDays: 30, stale: true, packageCount: 5 },
      depdb: { file: 'dependency-db.sample.json', entryCount: 3 },
      dependencies: EXPECTED_ROWS,
      summary: out.summary,
      warnings: [{ code: 'CATALOG_STALE', detail: { ageDays: 88, maxAgeDays: 30 } }],
      notes: [{ code: 'LOCKFILE_V1_PARTIAL' }, { code: 'ENGINES_UNKNOWN' }],
      verdict: 'FINDINGS', complete: false,
    });
  });

  it('reads nothing but is read-only: the service directory is byte-identical afterwards', async () => {
    const dir = nodeService();
    const before = snapshotTree(dir);
    await check(dir);
    expect(treeChangesSince(before, dir)).toEqual([]);
  });

  it('rows are sorted by name in code-unit order and carry exactly the fields of the spec', async () => {
    const out = jsonOf(await check(nodeService()));
    const names = out.dependencies.map((d: any) => d.name);
    expect(names).toEqual([...names].sort());
    for (const d of out.dependencies) expect(Object.keys(d).sort()).toEqual(['deprecatedInstalled', 'direct', 'dev', 'hostClass', 'inCatalog', 'info', 'installed', 'installedInLeap', 'name', 'reasons', 'recommendedTarget', 'targetInLeap', 'verdict'].sort());
  });
});

describe('catalog freshness (A02 to A04, A21)', () => {
  it('F3-A02 ageDays 88, stale, warning CATALOG_STALE, complete false', async () => {
    const out = jsonOf(await check(nodeService()));
    expect(out.catalog).toMatchObject({ ageDays: 88, stale: true, maxAgeDays: 30 });
    expect(out.warnings).toEqual([{ code: 'CATALOG_STALE', detail: { ageDays: 88, maxAgeDays: 30 } }]);
    expect(out.complete).toBe(false);
  });

  it('F3-A03 --max-age-days 120: not stale, no warning, complete true, still FINDINGS, exit 1', async () => {
    const r = await check(nodeService(), ['--max-age-days', '120']);
    const out = jsonOf(r);
    expect(r.exitCode).toBe(1);
    expect(out.catalog).toMatchObject({ stale: false, ageDays: 88, maxAgeDays: 120 });
    expect(out.warnings).toEqual([]);
    expect(out).toMatchObject({ complete: true, verdict: 'FINDINGS' });
  });

  it('the limit is exclusive: age 88 with --max-age-days 88 is not stale, with 87 it is', async () => {
    expect(jsonOf(await check(nodeService(), ['--max-age-days', '88'])).catalog.stale).toBe(false);
    expect(jsonOf(await check(nodeService(), ['--max-age-days', '87'])).catalog.stale).toBe(true);
  });

  it('F3-A04 NEGATIVE: --now before exportedAt: CATALOG_FROM_FUTURE, ageDays null, not stale, complete false', async () => {
    const out = jsonOf(await check(nodeService(), ['--now', '2026-08-01T00:00:00Z']));
    expect(out.catalog).toMatchObject({ ageDays: null, stale: false });
    expect(out.warnings.map((w: any) => w.code)).toEqual(['CATALOG_FROM_FUTURE']);
    expect(out.complete).toBe(false);
  });

  it('--now equal to exportedAt: ageDays 0, not stale; one second after: still 0', async () => {
    expect(jsonOf(await check(nodeService(), ['--now', '2026-09-01T00:00:00Z'])).catalog).toMatchObject({ ageDays: 0, stale: false });
    expect(jsonOf(await check(nodeService(), ['--now', '2026-09-01T00:00:01Z'])).catalog).toMatchObject({ ageDays: 0 });
    expect(jsonOf(await check(nodeService(), ['--now', '2026-08-31T23:59:59Z'])).catalog.ageDays).toBeNull();
  });

  it('--now accepts an offset and fractional seconds', async () => {
    expect(jsonOf(await check(nodeService(), ['--now', '2026-11-28T02:00:00.000+02:00'])).catalog.ageDays).toBe(88);
  });

  it('F3-A21 --fail-on inconclusive exits 1 whenever the verdict is not CLEAN (stale catalog, nothing else wrong)', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }] });
    const stale = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--fail-on', 'inconclusive']);
    expect(jsonOf(stale)).toMatchObject({ verdict: 'INCONCLUSIVE', complete: false });
    expect(stale.exitCode).toBe(1);
    const dflt = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]);
    expect(dflt.exitCode).toBe(0);
    const fresh = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', '2026-09-10T00:00:00Z', '--fail-on', 'inconclusive']);
    expect(jsonOf(fresh).verdict).toBe('CLEAN');
    expect(fresh.exitCode).toBe(0);
  });

  it('a catalog exported ten years ago is accepted and stale', async () => {
    const file = catalogFile((d) => { d.exportedAt = '2016-01-01T00:00:00Z'; });
    const out = jsonOf(await leapCli(['leap', 'check', nodeService(), '--catalog', file, '--leap-host', HOST, '--now', NOW]));
    expect(out.catalog.stale).toBe(true);
    expect(out.catalog.ageDays).toBeGreaterThan(3650);
  });
});

describe('per-dependency verdicts (A05 to A11)', () => {
  it('F3-A05 left-pad is blocked with RESOLVED_NON_LEAP and DEPRECATED_IN_LEAP, hostClass public-npm, also without any --leap-host', async () => {
    for (const extra of [[], ['--leap-host', HOST]]) {
      const r = await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--depdb', DEPDB, '--now', NOW, ...extra]);
      const row = jsonOf(r).dependencies.find((d: any) => d.name === 'left-pad');
      expect(row).toMatchObject({ verdict: 'blocked', hostClass: 'public-npm', reasons: ['RESOLVED_NON_LEAP', 'DEPRECATED_IN_LEAP'] });
    }
  });

  it('F3-A06 legacy-internal-lib: NOT_IN_LEAP with CATALOG_GAP_SUSPECTED and NO_RECOMMENDATION', async () => {
    const row = jsonOf(await check(nodeService())).dependencies.find((d: any) => d.name === 'legacy-internal-lib');
    expect(row).toMatchObject({ verdict: 'blocked', reasons: ['NOT_IN_LEAP'], info: ['CATALOG_GAP_SUSPECTED', 'NO_RECOMMENDATION'], inCatalog: 'no', installedInLeap: 'no', deprecatedInstalled: 'unknown' });
  });

  it('F3-A07 express 4.17.1: recommendedTarget 4.21.2 in LEAP, ok, UPGRADE_NEEDED_TARGET_AVAILABLE', async () => {
    expect(jsonOf(await check(nodeService())).dependencies.find((d: any) => d.name === 'express')).toMatchObject({ recommendedTarget: '4.21.2', targetInLeap: 'yes', verdict: 'ok', info: ['UPGRADE_NEEDED_TARGET_AVAILABLE'] });
  });

  it('F3-A08 mocha (dev): TARGET_NOT_IN_LEAP, review, dev true', async () => {
    expect(jsonOf(await check(nodeService())).dependencies.find((d: any) => d.name === 'mocha')).toMatchObject({ verdict: 'review', reasons: ['TARGET_NOT_IN_LEAP'], dev: true, targetInLeap: 'no', recommendedTarget: '10.8.2' });
  });

  it('F3-A09 accepts is transitive: direct false, dev null (from package.json; v1 lockfile cannot say)', async () => {
    expect(jsonOf(await check(nodeService())).dependencies.find((d: any) => d.name === 'accepts')).toMatchObject({ direct: false, dev: null });
  });

  it('F3-A10 without --depdb: depdb null, recommendedTarget null everywhere, blocked still 2, no NO_RECOMMENDATION noise', async () => {
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]);
    const out = jsonOf(r);
    expect(out.depdb).toBeNull();
    for (const d of out.dependencies) expect(d.recommendedTarget).toBeNull();
    expect(out.summary.verdicts).toEqual({ ok: 3, review: 0, blocked: 2, unknown: 0 });
    const flat = out.dependencies.flatMap((d: any) => d.info);
    expect(flat).not.toContain('NO_RECOMMENDATION');
    expect(flat).not.toContain('UPGRADE_NEEDED_TARGET_AVAILABLE');
    expect(out.dependencies.find((d: any) => d.name === 'mocha').verdict).toBe('ok');
    expect(out.dependencies.find((d: any) => d.name === 'express').verdict).toBe('ok');
  });

  it('F3-A11 without --leap-host: LEAP_HOST_NOT_CONFIGURED, non-public hosts unknown, no HOST_UNKNOWN, left-pad still blocked', async () => {
    const out = jsonOf(await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--depdb', DEPDB, '--now', NOW]));
    expect(out.warnings.map((w: any) => w.code)).toEqual(['CATALOG_STALE', 'LEAP_HOST_NOT_CONFIGURED']);
    const classes = Object.fromEntries(out.dependencies.map((d: any) => [d.name, d.hostClass]));
    expect(classes).toEqual({ accepts: 'unknown', express: 'unknown', 'left-pad': 'public-npm', 'legacy-internal-lib': 'unknown', mocha: 'unknown' });
    for (const d of out.dependencies) expect(d.reasons).not.toContain('HOST_UNKNOWN');
    const expected = EXPECTED_ROWS.map((row) => ({ ...row, hostClass: row.name === 'left-pad' ? 'public-npm' : 'unknown' }));
    expect(out.dependencies).toEqual(expected);
  });

  it('HOST_UNKNOWN is a review only when a LEAP host IS configured and the resolved value is absent or not a URL', async () => {
    const dir = generatedService({ deps: { express: '4.18.2', accepts: '1.3.8' }, packages: [{ name: 'express', version: '4.18.2', resolved: null }, { name: 'accepts', version: '1.3.8', resolved: 'not a url' }] });
    const withHost = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    for (const d of withHost.dependencies) expect(d).toMatchObject({ hostClass: 'unknown', verdict: 'review', reasons: ['HOST_UNKNOWN'] });
    const without = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--now', NOW]));
    for (const d of without.dependencies) expect(d).toMatchObject({ verdict: 'ok', reasons: [] });
  });

  it('a host that is neither public nor a configured LEAP host is class other and blocked', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2', resolved: 'https://mirror.example.invalid/express/-/express-4.18.2.tgz' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies[0]).toMatchObject({ hostClass: 'other', verdict: 'blocked', reasons: ['RESOLVED_NON_LEAP'] });
  });

  it('--leap-host accepts a registry URL and is case-insensitive; repeatable', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2', resolved: 'https://Mirror.Example.Invalid:8443/express/-/express-4.18.2.tgz' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', 'https://other.example.invalid/repository/npm/', '--leap-host', 'MIRROR.example.invalid', '--now', NOW]));
    expect(out.dependencies[0].hostClass).toBe('leap');
  });

  it('a version listed as deprecated blocks only that version; a version missing from the catalog is NOT_IN_LEAP', async () => {
    const cat = catalogFile((d) => { d.packages.find((p: any) => p.name === 'express').deprecated = ['4.18.2']; });
    const dir = generatedService({ deps: { express: '4.18.2', accepts: '1.3.8' }, packages: [{ name: 'express', version: '4.18.2' }, { name: 'accepts', version: '1.3.9' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies[0]).toMatchObject({ name: 'accepts', verdict: 'blocked', reasons: ['NOT_IN_LEAP'], inCatalog: 'yes', installedInLeap: 'no', deprecatedInstalled: 'no' });
    expect(out.dependencies[1]).toMatchObject({ name: 'express', verdict: 'blocked', reasons: ['DEPRECATED_IN_LEAP'], installedInLeap: 'yes' });
    const other = generatedService({ deps: { express: '4.17.1' }, packages: [{ name: 'express', version: '4.17.1' }] });
    expect(jsonOf(await leapCli(['leap', 'check', other, '--catalog', cat, '--leap-host', HOST, '--now', NOW])).dependencies[0].deprecatedInstalled).toBe('no');
  });

  it('several installed versions of one name give one row per name@version; nested copies are not direct', async () => {
    const dir = generatedService({
      lockfileVersion: 3, deps: { express: '4.18.2' },
      packages: [{ name: 'express', version: '4.18.2' }, { name: 'accepts', version: '1.3.8' }, { name: 'express', version: '4.17.1', nestedIn: 'accepts' }],
    });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies.map((d: any) => [d.name, d.installed, d.direct])).toEqual([['accepts', '1.3.8', false], ['express', '4.17.1', false], ['express', '4.18.2', true]]);
    expect(out.summary).toMatchObject({ checked: 3, direct: 1, transitive: 2 });
  });

  it('a nested copy resolved from the public registry is not hidden by a good top-level copy (the worst host class of a name@version wins)', async () => {
    const dir = generatedService({
      lockfileVersion: 3, deps: { express: '4.18.2' },
      packages: [{ name: 'express', version: '4.18.2' }, { name: 'accepts', version: '1.3.8' }, { name: 'express', version: '4.18.2', nestedIn: 'accepts', resolved: 'https://registry.npmjs.org/express/-/express-4.18.2.tgz' }],
    });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies.filter((d: any) => d.name === 'express')).toHaveLength(1);
    expect(out.dependencies.find((d: any) => d.name === 'express')).toMatchObject({ hostClass: 'public-npm', verdict: 'blocked' });
  });

  it('a scoped package, and a dependency in devDependencies, optionalDependencies', async () => {
    const cat = catalogFile((d) => { d.packages.push({ name: '@bank/core', versions: ['2.0.1'], deprecated: [] }); });
    const dir = generatedService({
      lockfileVersion: 2, deps: { '@bank/core': '2.0.1' }, devDeps: { mocha: '9.2.2' },
      packages: [{ name: '@bank/core', version: '2.0.1' }, { name: 'mocha', version: '9.2.2', dev: true }],
    });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies.map((d: any) => [d.name, d.direct, d.dev, d.verdict])).toEqual([['@bank/core', true, false, 'ok'], ['mocha', true, true, 'ok']]);
  });
});

describe('depdb statuses', () => {
  const depdbFile = (entries: unknown[]): string => writeJson(path.join(tempDir('nx-leap-'), 'depdb.json'), { schema: 1, entries });
  const entry = (name: string, ranges: unknown[]): unknown => ({ name, evidence: 'declared-engines', source: 'test', ranges });
  const run = async (name: string, version: string, ranges: unknown[]): Promise<any> => {
    const dir = generatedService({ deps: { [name]: version }, packages: [{ name, version }] });
    return jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--depdb', depdbFile([entry(name, ranges)]), '--leap-host', HOST, '--now', NOW])).dependencies[0];
  };

  it('breaks with no recommended target: COMPAT_BROKEN, blocked', async () => {
    expect(await run('express', '4.18.2', [{ range: '*', node24: 'breaks', recommendedTarget: null }])).toMatchObject({ verdict: 'blocked', reasons: ['COMPAT_BROKEN'] });
  });

  it('breaks with a recommended target that LEAP lists: not blocked by compat, UPGRADE_NEEDED_TARGET_AVAILABLE', async () => {
    expect(await run('express', '4.18.2', [{ range: '*', node24: 'breaks', recommendedTarget: '4.21.2' }])).toMatchObject({ verdict: 'ok', reasons: [], info: ['UPGRADE_NEEDED_TARGET_AVAILABLE'] });
  });

  it('breaks with a target that LEAP lacks: COMPAT_BROKEN (blocking) then TARGET_NOT_IN_LEAP (review)', async () => {
    expect(await run('express', '4.18.2', [{ range: '*', node24: 'breaks', recommendedTarget: '9.9.9' }])).toMatchObject({ verdict: 'blocked', reasons: ['COMPAT_BROKEN', 'TARGET_NOT_IN_LEAP'] });
  });

  it('unknown is never works: COMPAT_UNKNOWN review', async () => {
    expect(await run('express', '4.18.2', [{ range: '*', node24: 'unknown', recommendedTarget: null }])).toMatchObject({ verdict: 'review', reasons: ['COMPAT_UNKNOWN'] });
  });

  it('works needs no review; the first matching range in file order wins', async () => {
    expect(await run('express', '4.18.2', [{ range: '<4.0.0', node24: 'breaks', recommendedTarget: null }, { range: '>=4.0.0', node24: 'works', recommendedTarget: null }, { range: '*', node24: 'breaks', recommendedTarget: null }])).toMatchObject({ verdict: 'ok' });
    expect(await run('express', '4.18.2', [{ range: '*', node24: 'unknown', recommendedTarget: null }, { range: '>=4.0.0', node24: 'works', recommendedTarget: null }])).toMatchObject({ verdict: 'review' });
  });

  it('an entry with no matching range is NO_RECOMMENDATION, not COMPAT_UNKNOWN', async () => {
    expect(await run('express', '4.18.2', [{ range: '>=5', node24: 'works', recommendedTarget: null }])).toMatchObject({ verdict: 'ok', info: ['NO_RECOMMENDATION'] });
  });

  it('the field name `recommended` (EXPECTED.md wording) is accepted as an alias of recommendedTarget', async () => {
    expect(await run('express', '4.17.1', [{ range: '*', node24: 'needs-upgrade', recommended: '4.21.2' }])).toMatchObject({ recommendedTarget: '4.21.2', targetInLeap: 'yes' });
  });

  it('the evidence level of a dependency-compat database is carried as DEPDB_EVIDENCE_<level>', async () => {
    const compat = path.join(readFixtureRoot(), 'data', 'dependency-compat.json');
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--depdb', compat, '--leap-host', HOST, '--now', NOW]));
    expect(out.depdb).toMatchObject({ file: 'dependency-compat.json' });
    const row = out.dependencies[0];
    expect(row.info.some((i: string) => i.startsWith('DEPDB_EVIDENCE_'))).toBe(true);
    expect(row.verdict).toBe('review'); // express 4.x: the database has no Node 24 statement ("verify" -> unknown)
    expect(row.reasons).toEqual(['COMPAT_UNKNOWN']);
  });

  it('NODE_ENGINE_CONFLICT (v2/v3 lockfile engines exclude the target and nothing is recommended)', async () => {
    const cat = catalogFile((d) => { d.packages.push({ name: 'old-lib', versions: ['1.0.0'], deprecated: [] }, { name: 'new-lib', versions: ['1.0.0'], deprecated: [] }); });
    const dir = generatedService({
      lockfileVersion: 3, deps: { 'old-lib': '1.0.0', 'new-lib': '1.0.0' },
      packages: [{ name: 'old-lib', version: '1.0.0', engines: '<20' }, { name: 'new-lib', version: '1.0.0', engines: '>=18' }],
    });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--leap-host', HOST, '--now', NOW]));
    expect(out.lockfile.lockfileVersion).toBe(3);
    expect(out.dependencies.find((d: any) => d.name === 'old-lib')).toMatchObject({ verdict: 'review', reasons: ['NODE_ENGINE_CONFLICT'] });
    expect(out.dependencies.find((d: any) => d.name === 'new-lib')).toMatchObject({ verdict: 'ok', reasons: [] });
    expect(out.notes).toEqual([]);
    // a recommended target in the depdb removes the conflict (the upgrade path exists)
    const db = writeJson(path.join(tempDir('nx-leap-'), 'd.json'), { schema: 1, entries: [{ name: 'old-lib', evidence: 'x', source: 'x', ranges: [{ range: '*', node24: 'needs-upgrade', recommendedTarget: '1.0.0' }] }] });
    const again = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--depdb', db, '--leap-host', HOST, '--now', NOW]));
    expect(again.dependencies.find((d: any) => d.name === 'old-lib').reasons).toEqual([]);
  });

  it('an unparsable engines range is ignored, not a conflict', async () => {
    const cat = catalogFile((d) => { d.packages.push({ name: 'odd-lib', versions: ['1.0.0'], deprecated: [] }); });
    const dir = generatedService({ lockfileVersion: 3, deps: { 'odd-lib': '1.0.0' }, packages: [{ name: 'odd-lib', version: '1.0.0', engines: 'not a range' }] });
    expect(jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--leap-host', HOST, '--now', NOW])).dependencies[0].reasons).toEqual([]);
  });
});

function readFixtureRoot(): string { return path.resolve(import.meta.dirname, '..'); }

describe('F3-A25 lockfile version 1', () => {
  it('notes LOCKFILE_V1_PARTIAL and ENGINES_UNKNOWN once; no NODE_ENGINE_CONFLICT', async () => {
    const out = jsonOf(await check(nodeService()));
    expect(out.notes).toEqual([{ code: 'LOCKFILE_V1_PARTIAL' }, { code: 'ENGINES_UNKNOWN' }]);
    for (const d of out.dependencies) expect(d.reasons).not.toContain('NODE_ENGINE_CONFLICT');
  });

  it('a version 2 lockfile has no notes', async () => {
    const dir = generatedService({ lockfileVersion: 2, deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    expect(out.notes).toEqual([]);
    expect(out.lockfile).toEqual({ file: 'package-lock.json', lockfileVersion: 2, packages: 1 });
  });
});

describe('F3-A22, A23 CLEAN and never CLEAN', () => {
  const depdbAll = (): string => writeJson(path.join(tempDir('nx-leap-'), 'db.json'), {
    schema: 1, entries: ['accepts', 'express'].map((name) => ({ name, evidence: 'declared-engines', source: 'test', ranges: [{ range: '*', node24: 'works', recommendedTarget: null }] })),
  });
  const cleanDir = (): string => generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }, { name: 'accepts', version: '1.3.8' }] });
  const FRESH = '2026-09-10T00:00:00Z';

  it('F3-A22 all ok, fresh catalog, a depdb entry for every package: CLEAN, complete, exit 0', async () => {
    const r = await leapCli(['leap', 'check', cleanDir(), '--catalog', CATALOG, '--depdb', depdbAll(), '--leap-host', HOST, '--now', FRESH]);
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r)).toMatchObject({ verdict: 'CLEAN', complete: true, warnings: [], summary: { verdicts: { ok: 2, review: 0, blocked: 0, unknown: 0 } } });
  });

  it('F3-A23 a stale catalog makes the same input INCONCLUSIVE', async () => {
    const out = jsonOf(await leapCli(['leap', 'check', cleanDir(), '--catalog', CATALOG, '--depdb', depdbAll(), '--leap-host', HOST, '--now', '2026-12-31T00:00:00Z']));
    expect(out).toMatchObject({ verdict: 'INCONCLUSIVE', complete: false });
  });

  it('F3-A23 one unknown verdict (a lockfile entry without a version) makes it INCONCLUSIVE even with a fresh catalog', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }, { name: 'accepts', version: null }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', FRESH]));
    expect(out.summary.verdicts).toEqual({ ok: 1, review: 0, blocked: 0, unknown: 1 });
    expect(out.dependencies.find((d: any) => d.name === 'accepts')).toMatchObject({ verdict: 'unknown', installed: null, reasons: [] });
    expect(out).toMatchObject({ verdict: 'INCONCLUSIVE', complete: false });
  });

  it('a name that is not a valid npm name is reported as unknown (and printed only when it is plainly safe)', async () => {
    const dir = generatedService({ deps: {}, packages: [{ name: 'Weird_Name', version: '1.0.0' }, { name: 'https:evil', version: '1.0.0' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', FRESH]));
    expect(out.dependencies.map((d: any) => [d.name, d.verdict])).toEqual([['Weird_Name', 'unknown'], ['{invalid-name}', 'unknown']]);
  });
});

describe('F3-A20 --fail-on and the exit codes', () => {
  const reviewOnly = (): string => generatedService({ devDeps: { mocha: '9.2.2' }, packages: [{ name: 'mocha', version: '9.2.2', dev: true }] });
  const base = (dir: string, extra: string[]): string[] => ['leap', 'check', dir, '--catalog', CATALOG, '--depdb', DEPDB, '--leap-host', HOST, '--now', NOW, ...extra];

  it('a directory whose worst result is review: default exit 0, --fail-on review exit 1, --fail-on blocked exit 0', async () => {
    const dir = reviewOnly();
    const dflt = await leapCli(base(dir, []));
    expect(jsonOf(dflt).summary.verdicts).toMatchObject({ review: 1, blocked: 0 });
    expect(dflt.exitCode).toBe(0);
    expect((await leapCli(base(dir, ['--fail-on', 'review']))).exitCode).toBe(1);
    expect((await leapCli(base(dir, ['--fail-on', 'blocked']))).exitCode).toBe(0);
  });

  it('blocked results exit 1 under every level', async () => {
    for (const level of ['blocked', 'review', 'inconclusive']) expect((await check(nodeService(), ['--fail-on', level])).exitCode).toBe(1);
  });

  it('an all-ok service exits 0 under blocked and review', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }] });
    for (const level of ['blocked', 'review']) expect((await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--fail-on', level])).exitCode).toBe(0);
  });

  it.each([
    ['--fail-on', 'maybe'], ['--format', 'xml'], ['--now', 'yesterday'], ['--now', '2026-02-30T00:00:00Z'], ['--now', '2026-11-28'], ['--max-age-days', '-1'], ['--max-age-days', 'x'], ['--max-age-days', '1.5'],
    ['--target', 'x'], ['--target', '0'], ['--leap-host', 'bad host'], ['--leap-host', ''],
  ])('an invalid %s %s exits 2 with an empty stdout', async (flag, value) => {
    const r = await check(nodeService(), [flag!, value!]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr.startsWith('nexus: ')).toBe(true);
  });

  it('the value of a bad --leap-host is not echoed', async () => {
    const r = await check(nodeService(), ['--leap-host', `bad host ${FAKE_TOKEN_DO_NOT_READ}`]);
    expect(r.exitCode).toBe(2);
    expect(seedsIn({ e: r.stderr, o: r.stdout })).toEqual([]);
  });

  it('--target 22 is accepted and noted when a depdb is given', async () => {
    const out = jsonOf(await check(nodeService(), ['--target', '22']));
    expect(out.target).toBe(22);
    expect(out.notes).toContainEqual({ code: 'DEPDB_DESCRIBES_NODE_24' });
  });
});

describe('--format text', () => {
  it('prints the table with the same facts and no URL, host or integrity value', async () => {
    const r = await check(nodeService(), ['--format', 'text']);
    expect(r.exitCode).toBe(1);
    expect(() => JSON.parse(r.stdout)).toThrow();
    for (const needle of ['accepts', 'left-pad', 'RESOLVED_NON_LEAP,DEPRECATED_IN_LEAP', 'CATALOG_STALE', 'verdict FINDINGS, complete no', '5 checked (4 direct, 1 transitive): ok 2, review 1, blocked 2, unknown 0']) expect(r.stdout).toContain(needle);
    for (const hidden of ['http', HOST, 'sha512', 'integrity']) expect(r.stdout).not.toContain(hidden);
  });
});

describe('F3-A12 to A14 .npmrc: presence only', () => {
  it('F3-A12 the fs spy sees no read of .npmrc; the output says present, project, contentRead false', async () => {
    const dir = nodeService();
    expect(existsSync(path.join(dir, '.npmrc'))).toBe(true);
    const spy = createFsSpy();
    let r;
    try { r = await check(dir); } finally { spy.restore(); }
    expect(spy.calls.length).toBeGreaterThan(0);
    expect(spy.forbiddenReads()).toEqual([]);
    expect(spy.callsFor('.npmrc')).toEqual([]);
    expect(jsonOf(r!).npmrc).toEqual({ present: true, location: 'project', contentRead: false });
  });

  it('presence is reported even when the file cannot be opened (mode 000): NEXUS never needs to open it', async () => {
    const dir = nodeService();
    lockSecretFiles(dir);
    expect(jsonOf(await check(dir)).npmrc).toEqual({ present: true, location: 'project', contentRead: false });
  });

  it('F3-A13 NEGATIVE: the token and _authToken are absent from stdout, stderr, --out and the audit log; the .npmrc host never appears', async () => {
    for (const hostArgs of [['--leap-host', HOST], []]) {
      const dir = nodeService();
      const work = tempDir('nx-leap-out-');
      const out = path.join(work, 'report.json'), audit = path.join(work, 'audit.jsonl');
      const r = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--depdb', DEPDB, '--now', NOW, ...hostArgs, '--out', out, '--audit-log', audit]);
      expect(r.exitCode).toBe(1);
      const texts = { stdout: r.stdout, stderr: r.stderr, out: readFileSync(out, 'utf8'), audit: readFileSync(audit, 'utf8') };
      expect(seedsIn(texts, ['_authToken', FAKE_TOKEN_DO_NOT_READ, 'always-auth'])).toEqual([]);
      for (const [k, v] of Object.entries(texts)) expect(v, `${k} names the registry host`).not.toContain(HOST + '/');
      expect(texts.stdout).not.toContain('leap.example.invalid');
    }
  });

  it('F3-A14 .npmrc removed: present false, location null', async () => {
    const dir = nodeService();
    rmSync(path.join(dir, '.npmrc'));
    expect(jsonOf(await check(dir)).npmrc).toEqual({ present: false, location: null, contentRead: false });
  });

  it('a .npmrc in a parent folder is not examined (project level only)', async () => {
    const dir = nodeService();
    rmSync(path.join(dir, '.npmrc'));
    writeFileSync(path.join(path.dirname(dir), '.npmrc'), 'registry=https://x.invalid/\n');
    expect(jsonOf(await check(dir)).npmrc.present).toBe(false);
  });

  it('a lockfile resolved value, an integrity value and a registry URL never appear in the output', async () => {
    const text = (await check(nodeService())).stdout;
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toContain('sha512');
    expect(text).not.toContain('registry.npmjs.org');
  });
});

describe('inputs: catalog, lockfile and package.json (A16, A17, A26)', () => {
  it('F3-A16 a missing catalog: exit 2, empty stdout, "cannot read catalog"', async () => {
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', path.join(tempDir('nx-leap-'), 'none.json'), '--now', NOW]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('nexus: cannot read catalog');
  });

  it('no --catalog and no NEXUS_LEAP_CATALOG: exit 2 naming both', async () => {
    const saved = process.env.NEXUS_LEAP_CATALOG;
    delete process.env.NEXUS_LEAP_CATALOG;
    try {
      const r = await leapCli(['leap', 'check', nodeService(), '--now', NOW]);
      expect(r.exitCode).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('NEXUS_LEAP_CATALOG');
    } finally { if (saved !== undefined) process.env.NEXUS_LEAP_CATALOG = saved; }
  });

  it('F3-A17 an invalid-JSON catalog: exit 2, the file is named, the content is not echoed', async () => {
    const file = path.join(tempDir('nx-leap-'), 'broken.json');
    writeFileSync(file, `{ "schema": 1, "token": "${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}", `);
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', file, '--now', NOW]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('broken.json');
    expect(seedsIn({ e: r.stderr, o: r.stdout })).toEqual([]);
    expect(r.stderr).not.toContain('"schema"');
  });

  it('an invalid catalog under leap check: exit 2, stdout empty, the error list on stderr without values', async () => {
    const file = catalogFile((d) => { d.token = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E; delete d.exportedAt; });
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', file, '--now', NOW]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('exportedAt');
    expect(seedsIn({ e: r.stderr })).toEqual([]);
  });

  it('an invalid or unreadable --depdb: exit 2; a missing depdb FLAG is fine', async () => {
    const bad = writeJson(path.join(tempDir('nx-leap-'), 'bad.json'), { schema: 1, entries: [{ name: 'express', ranges: [{ range: 'not a range', node24: 'sure' }] }] });
    const a = await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--depdb', bad, '--now', NOW]);
    expect(a.exitCode).toBe(2);
    expect(a.stderr).toContain('entries[0].ranges[0]');
    expect(a.stdout).toBe('');
    const b = await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--depdb', path.join(tempDir('nx-leap-'), 'none.json'), '--now', NOW]);
    expect(b.exitCode).toBe(2);
    const garbage = path.join(tempDir('nx-leap-'), 'g.json');
    writeFileSync(garbage, '[1,2,3]');
    expect((await leapCli(['leap', 'check', nodeService(), '--catalog', CATALOG, '--depdb', garbage, '--now', NOW])).exitCode).toBe(2);
  });

  it('F3-A26 the lockfile is absent: exit 2 "no package-lock.json"; shrinkwrap only: exit 2 naming it', async () => {
    const none = generatedService({ noLock: true, packages: [] });
    const r = await leapCli(['leap', 'check', none, '--catalog', CATALOG, '--now', NOW]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('nexus: no package-lock.json');
    const shrink = generatedService({ shrinkwrap: true, packages: [{ name: 'express', version: '4.18.2' }] });
    const s = await leapCli(['leap', 'check', shrink, '--catalog', CATALOG, '--now', NOW]);
    expect(s.exitCode).toBe(2);
    expect(s.stderr).toContain('no package-lock.json');
    expect(s.stderr).toContain('npm-shrinkwrap.json');
  });

  it('an unreadable package.json, an unsupported lockfileVersion and a broken lockfile: exit 2', async () => {
    const dir = generatedService({ packages: [{ name: 'express', version: '4.18.2' }] });
    writeFileSync(path.join(dir, 'package.json'), '{nope');
    const a = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--now', NOW]);
    expect(a.exitCode).toBe(2);
    expect(a.stderr).toContain('package.json');
    const v = generatedService({ lockfileVersion: 3, packages: [{ name: 'express' }] });
    writeJson(path.join(v, 'package-lock.json'), { lockfileVersion: 7, packages: {} });
    expect((await leapCli(['leap', 'check', v, '--catalog', CATALOG, '--now', NOW])).exitCode).toBe(2);
    const broken = generatedService({ packages: [] });
    writeFileSync(path.join(broken, 'package-lock.json'), '{"lockfileVersion": 1,');
    expect((await leapCli(['leap', 'check', broken, '--catalog', CATALOG, '--now', NOW])).exitCode).toBe(2);
    expect((await leapCli(['leap', 'check', path.join(tempDir('nx-leap-'), 'nothing'), '--catalog', CATALOG, '--now', NOW])).exitCode).toBe(2);
  });

  it('CRLF and BOM in the catalog, the depdb and package.json are tolerated', async () => {
    const dir = nodeService();
    const bom = (file: string): string => { const out = path.join(tempDir('nx-leap-'), path.basename(file)); writeFileSync(out, '\uFEFF' + readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n')); return out; };
    const pkg = path.join(dir, 'package.json');
    writeFileSync(pkg, '\uFEFF' + readFileSync(pkg, 'utf8').replace(/\n/g, '\r\n'));
    const r = await leapCli(['leap', 'check', dir, '--catalog', bom(CATALOG), '--depdb', bom(DEPDB), '--leap-host', HOST, '--now', NOW]);
    expect(jsonOf(r).dependencies).toEqual(EXPECTED_ROWS);
  });
});

describe('secrets in lockfile content (A27 to A29)', () => {
  it('F3-A27 a git+ssh resolved value is class other, RESOLVED_NON_LEAP, and the URL is never printed', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2', resolved: 'git+ssh://git@git.example.invalid/team/express.git#abcdef1234' }] });
    const r = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]);
    expect(jsonOf(r).dependencies[0]).toMatchObject({ hostClass: 'other', verdict: 'blocked', reasons: ['RESOLVED_NON_LEAP'] });
    for (const needle of ['git+ssh', 'git.example.invalid', 'abcdef1234']) expect(r.stdout).not.toContain(needle);
    for (const resolved of ['file:../libs/express', 'github:expressjs/express', 'git://example.invalid/x.git']) {
      const d = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2', resolved }] });
      expect(jsonOf(await leapCli(['leap', 'check', d, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW])).dependencies[0].hostClass).toBe('other');
    }
  });

  it('F3-A28 NEGATIVE: credentials inside a resolved URL never reach the output; the class comes from the host name only', async () => {
    const resolved = `https://user:${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}@${HOST}/repository/npm/express/-/express-4.18.2.tgz`;
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2', resolved }] });
    const work = tempDir('nx-leap-out-');
    const out = path.join(work, 'r.json'), audit = path.join(work, 'a.jsonl');
    const r = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--out', out, '--audit-log', audit]);
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r).dependencies[0]).toMatchObject({ hostClass: 'leap', verdict: 'ok' });
    expect(seedsIn({ stdout: r.stdout, stderr: r.stderr, out: readFileSync(out, 'utf8'), audit: readFileSync(audit, 'utf8') }, ['user:'])).toEqual([]);
    const noHost = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--now', NOW]);
    expect(jsonOf(noHost).dependencies[0].hostClass).toBe('unknown');
    expect(seedsIn({ s: noHost.stdout })).toEqual([]);
  });

  it('F3-A29 NEGATIVE: a package named like the seed is printed as {redacted} with NAME_REDACTED (review)', async () => {
    const dir = generatedService({ deps: { express: '4.18.2' }, packages: [{ name: 'express', version: '4.18.2' }, { name: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, version: '1.0.0' }] });
    const work = tempDir('nx-leap-out-');
    const out = path.join(work, 'r.json'), audit = path.join(work, 'a.jsonl');
    const r = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--out', out, '--audit-log', audit]);
    expect(r.exitCode).toBe(0);
    const row = jsonOf(r).dependencies.find((d: any) => d.name === '{redacted}');
    expect(row).toMatchObject({ verdict: 'review', reasons: ['NAME_REDACTED'], installed: '1.0.0' });
    expect(seedsIn({ stdout: r.stdout, out: readFileSync(out, 'utf8'), audit: readFileSync(audit, 'utf8') })).toEqual([]);
    const text = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--format', 'text']);
    expect(seedsIn({ t: text.stdout })).toEqual([]);
    expect(text.stdout).toContain('{redacted}');
  });

  it.each([
    ['a hex run of 32', 'a'.repeat(32)], ['a token prefix', 'ghp_abcdefghijklmnop'], ['a mixed-case token', 'Abcdefghijklmnopqrstuvwx1'],
  ])('%s as a package name is redacted', async (_n, name) => {
    const dir = generatedService({ packages: [{ name, version: '1.0.0' }] });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies[0]).toMatchObject({ name: '{redacted}', reasons: ['NAME_REDACTED'] });
  });

  it('long hyphenated real package names are NOT redacted', async () => {
    const names = ['babel-plugin-transform-es2015-modules-commonjs', '@babel/plugin-proposal-async-generator-functions', 'eslint-plugin-react-hooks'];
    const cat = catalogFile((d) => { for (const name of names) d.packages.push({ name, versions: ['1.0.0'], deprecated: [] }); });
    const dir = generatedService({ packages: names.map((name) => ({ name, version: '1.0.0' })) });
    const out = jsonOf(await leapCli(['leap', 'check', dir, '--catalog', cat, '--leap-host', HOST, '--now', NOW]));
    expect(out.dependencies.map((d: any) => d.name).sort()).toEqual([...names].sort());
    for (const d of out.dependencies) expect(d.verdict).toBe('ok');
  });

  it('the egress filter refuses an output that would carry a seed (a package.json name) and writes nothing', async () => {
    const dir = generatedService({ name: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, packages: [{ name: 'express', version: '4.18.2' }] });
    const out = path.join(tempDir('nx-leap-out-'), 'r.json');
    const r = await leapCli(['leap', 'check', dir, '--catalog', CATALOG, '--leap-host', HOST, '--now', NOW, '--out', out]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('refusing to write output');
    expect(existsSync(out)).toBe(false);
    expect(seedsIn({ e: r.stderr })).toEqual([]);
  });
});

describe('F3-A30 --out', () => {
  it('a new file outside the project is written once (JSON equal to stdout); an existing file is refused and kept', async () => {
    const dir = nodeService();
    const out = path.join(tempDir('nx-leap-out-'), 'leap.json');
    const r = await check(dir, ['--out', out]);
    expect(r.exitCode).toBe(1);
    expect(readFileSync(out, 'utf8')).toBe(r.stdout);
    const again = await check(dir, ['--out', out]);
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('already exists');
    expect(readFileSync(out, 'utf8')).toBe(r.stdout);
  });

  it('--out inside the project exits 2 and writes nothing; so does a missing parent folder', async () => {
    const dir = nodeService();
    const before = snapshotTree(dir);
    const a = await check(dir, ['--out', path.join(dir, 'leap.json')]);
    expect(a.exitCode).toBe(2);
    expect(a.stdout).toBe('');
    expect(treeChangesSince(before, dir)).toEqual([]);
    const b = await check(dir, ['--out', path.join(tempDir('nx-leap-out-'), 'missing', 'leap.json')]);
    expect(b.exitCode).toBe(2);
    expect(b.stdout).toBe('');
  });

  it('with --format text the out file still holds the JSON report', async () => {
    const out = path.join(tempDir('nx-leap-out-'), 'leap.json');
    await check(nodeService(), ['--format', 'text', '--out', out]);
    expect(readJson(out)).toMatchObject({ kind: 'nexus-leap-check' });
  });

  it('an invalid flag writes no out file', async () => {
    const out = path.join(tempDir('nx-leap-out-'), 'leap.json');
    expect((await check(nodeService(), ['--out', out, '--now', 'bad'])).exitCode).toBe(2);
    expect(existsSync(out)).toBe(false);
  });
});

describe('F3-A36 environment fallbacks', () => {
  async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    const saved: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  }

  it('NEXUS_LEAP_CATALOG, NEXUS_DEPDB and NEXUS_LEAP_HOSTS replace the flags', async () => {
    const r = await withEnv({ NEXUS_LEAP_CATALOG: CATALOG, NEXUS_DEPDB: DEPDB, NEXUS_LEAP_HOSTS: ` other.example.invalid , ${HOST},, ` }, () => leapCli(['leap', 'check', nodeService(), '--now', NOW]));
    expect(r.exitCode).toBe(1);
    expect(jsonOf(r).dependencies).toEqual(EXPECTED_ROWS);
  });

  it('a flag wins over the environment (catalog, depdb and hosts)', async () => {
    const wrongCatalog = catalogFile((d) => { d.packages = [{ name: 'only-this', versions: ['1.0.0'], deprecated: [] }]; });
    const r = await withEnv({ NEXUS_LEAP_CATALOG: wrongCatalog, NEXUS_DEPDB: path.join(tempDir('nx-leap-'), 'none.json'), NEXUS_LEAP_HOSTS: 'elsewhere.example.invalid' }, () => check(nodeService()));
    expect(r.exitCode).toBe(1);
    expect(jsonOf(r).dependencies).toEqual(EXPECTED_ROWS);
  });

  it('leapOptionsFromFlags is the same logic for other callers (deps --leap)', () => {
    const o = leapOptionsFromFlags({ now: NOW, maxAgeDays: '45' }, { NEXUS_LEAP_CATALOG: 'c.json', NEXUS_LEAP_HOSTS: 'a.invalid,b.invalid' });
    expect(o).toMatchObject({ catalog: 'c.json', leapHosts: ['a.invalid', 'b.invalid'], maxAgeDays: 45 });
    expect(o.now?.toISOString()).toBe('2026-11-28T00:00:00.000Z');
    expect(() => leapOptionsFromFlags({}, {})).toThrow(/NEXUS_LEAP_CATALOG/);
  });
});

describe('leapCheck and leapForDeps (the library seam)', () => {
  const opts = { catalog: CATALOG, depdb: DEPDB, leapHosts: [HOST], now: new Date(NOW) };

  it('leapCheck returns the report the command prints', async () => {
    const dir = nodeService();
    expect(JSON.parse(JSON.stringify(leapCheck(dir, opts)))).toEqual(jsonOf(await check(dir)));
  });

  it('F3-A31 (library half) leapForDeps returns the same dependencies, summary and warnings as leap check, without the envelope', () => {
    const dir = nodeService();
    const full = leapCheck(dir, opts);
    const forDeps = leapForDeps(dir, opts);
    expect(forDeps.dependencies).toEqual(full.dependencies);
    expect(forDeps).toEqual({ catalog: full.catalog, depdb: full.depdb, dependencies: full.dependencies, summary: full.summary, warnings: full.warnings, notes: full.notes, verdict: full.verdict, complete: full.complete });
    expect(Object.keys(forDeps)).not.toContain('service');
  });

  it('leapForDeps throws a plain Error subclass with the CLI message for a bad catalog (deps prints "nexus: <message>", exit 2)', () => {
    expect(() => leapForDeps(nodeService(), { ...opts, catalog: path.join(tempDir('nx-leap-'), 'none.json') })).toThrow(/cannot read catalog/);
  });
});

describe('F3-A33 determinism and odd directory names', () => {
  it('two runs give byte-identical stdout; the directory name is the only thing that changes with a different folder name', async () => {
    const dir = nodeService();
    const a = await check(dir), b = await check(dir);
    expect(b.stdout).toBe(a.stdout);
    const odd = nodeService({ dirName: 'my service \u00e9' });
    const c = await check(odd);
    expect(c.exitCode).toBe(1);
    expect(jsonOf(c).service.dirName).toBe('my service \u00e9');
    expect({ ...jsonOf(c), service: null }).toEqual({ ...jsonOf(a), service: null });
  });
});

describe('the sample files stay what the SPEC says', () => {
  it('EXPECTED.md names the same five packages as the catalog fixture lists', () => {
    const text = readFixture('leap', 'EXPECTED.md');
    for (const row of EXPECTED_ROWS) expect(text).toContain(`| ${row.name} |`);
    expect(makeServiceCopy('node14-lockfile-v1')).toBeTruthy();
  });
});
