import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildCatalog, catalogTemplate, loadCatalog, safeName, validateCatalog } from '../src/leap/catalog.js';
import { adaptDependencyCompat, loadDepdb, lookupDepdb } from '../src/leap/depdb.js';
import { classifyResolved, normaliseLeapHost, readResolvedHosts } from '../src/leap/resolved.js';
import { freshness, parseIsoInstant } from '../src/leap/age.js';
import { REPO_ROOT, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, createFsSpy, seedsIn, tempDir } from './phase3-helpers.js';
import { CATALOG, DEPDB, HOST, NOW, catalogFile, check, generatedService, jsonOf, leapCli, nodeService, readJson, writeJson } from './leap-support.js';

// T43 F3: the catalog (SPEC 3.2), `validate-catalog`, `template`, the dependency database adapter (3.3) and the resolved host-class reader (3.5).

const validate = async (file: string): Promise<{ exit: number; out: any; err: string }> => {
  const r = await leapCli(['leap', 'validate-catalog', file]);
  return { exit: r.exitCode, out: r.stdout === '' ? null : JSON.parse(r.stdout), err: r.stderr };
};

describe('F3-A19 validate-catalog', () => {
  it('the sample catalog is valid: exit 0, exactly { valid: true, packages: 5 }', async () => {
    const r = await leapCli(['leap', 'validate-catalog', CATALOG]);
    expect(r.exitCode).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ valid: true, packages: 5 });
  });

  it('a missing file: exit 2, stderr only', async () => {
    const r = await leapCli(['leap', 'validate-catalog', path.join(tempDir('nx-leap-'), 'none.json')]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('cannot read catalog');
  });

  it('not JSON: exit 2, the file named, no content', async () => {
    const f = path.join(tempDir('nx-leap-'), 'bad.json');
    writeFileSync(f, `not json ${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}`);
    const r = await leapCli(['leap', 'validate-catalog', f]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('bad.json');
    expect(seedsIn({ e: r.stderr, o: r.stdout })).toEqual([]);
  });

  it('the catalog may carry a BOM and CRLF line ends', async () => {
    const f = path.join(tempDir('nx-leap-'), 'c.json');
    writeFileSync(f, '\uFEFF' + readFileSync(CATALOG, 'utf8').replace(/\r?\n/g, '\r\n'));
    expect((await validate(f)).out).toEqual({ valid: true, packages: 5 });
  });

  it('a catalog over 50 MiB is refused as FILE_TOO_LARGE without being read', async () => {
    const f = path.join(tempDir('nx-leap-'), 'huge.json');
    writeFileSync(f, Buffer.alloc(50 * 1024 * 1024 + 1, 0x20));
    const r = await leapCli(['leap', 'validate-catalog', f]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('FILE_TOO_LARGE');
  });
});

describe('F3-A18 catalog schema errors (the nine cases of EXPECTED.md, one test each)', () => {
  const expectError = async (edit: (d: any) => any | void, errPath: string): Promise<void> => {
    const r = await validate(catalogFile(edit));
    expect(r.exit).toBe(2);
    expect(r.out.valid).toBe(false);
    expect(r.out.errors.map((e: any) => e.path), JSON.stringify(r.out.errors)).toContain(errPath);
    for (const e of r.out.errors) { expect(Object.keys(e).sort()).toEqual(['message', 'path']); expect(typeof e.message).toBe('string'); }
    expect(seedsIn({ o: JSON.stringify(r.out), e: r.err })).toEqual([]);
  };

  it('1 missing exportedAt', () => expectError((d) => { delete d.exportedAt; }, 'exportedAt'));
  it('2 exportedAt not an ISO-8601 instant', () => expectError((d) => { d.exportedAt = '01/09/2026'; }, 'exportedAt'));
  it('3 packages not an array', () => expectError((d) => { d.packages = { express: {} }; }, 'packages'));
  it('4 duplicate name', () => expectError((d) => { d.packages[2].name = 'express'; }, 'packages[2].name'));
  it('5 versions not an array of strings', async () => {
    await expectError((d) => { d.packages[0].versions = '1.3.8'; }, 'packages[0].versions');
    await expectError((d) => { d.packages[0].versions = [1, 2]; }, 'packages[0].versions[0]');
  });
  it('6 a version that is not valid semver', () => expectError((d) => { d.packages[1].versions.push('4.x'); }, 'packages[1].versions[3]'));
  it('7 a deprecated entry that is neither "*" nor listed', () => expectError((d) => { d.packages[1].deprecated = ['9.9.9']; }, 'packages[1].deprecated[0]'));
  it('8 a nodeEngines key that is not a listed version', () => expectError((d) => { d.packages[1].nodeEngines['9.9.9'] = '>=1'; }, 'packages[1].nodeEngines["9.9.9"]'));
  it('9 an unknown top-level key `token` is rejected and its value never echoed', async () => {
    const r = await validate(catalogFile((d) => { d.token = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E; }));
    expect(r.exit).toBe(2);
    expect(r.out.errors).toEqual([{ path: '$', message: expect.stringContaining('token') }]);
    expect(seedsIn({ o: JSON.stringify(r.out), e: r.err })).toEqual([]);
  });

  it('an unknown key whose NAME is a secret is rejected and its name withheld', async () => {
    const r = await validate(catalogFile((d) => { d[FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E] = 1; d.packages[0].ghp_abcdefghijklmnopqrstuvwxyz0123456789 = 1; }));
    expect(r.exit).toBe(2);
    expect(JSON.stringify(r.out)).toContain('<name withheld>');
    expect(seedsIn({ o: JSON.stringify(r.out) }, ['ghp_'])).toEqual([]);
  });

  it.each([
    ['schema 2', (d: any) => { d.schema = 2; }, 'schema'],
    ['schema as text', (d: any) => { d.schema = '1'; }, 'schema'],
    ['an impossible date', (d: any) => { d.exportedAt = '2026-02-30T00:00:00Z'; }, 'exportedAt'],
    ['a date without a zone', (d: any) => { d.exportedAt = '2026-09-01T00:00:00'; }, 'exportedAt'],
    ['an upper-case name', (d: any) => { d.packages[0].name = 'Accepts'; }, 'packages[0].name'],
    ['an empty name', (d: any) => { d.packages[0].name = ''; }, 'packages[0].name'],
    ['a name with a space', (d: any) => { d.packages[0].name = 'a b'; }, 'packages[0].name'],
    ['a package that is not an object', (d: any) => { d.packages[0] = 'accepts'; }, 'packages[0]'],
    ['a duplicate version', (d: any) => { d.packages[0].versions = ['1.3.8', '1.3.8']; }, 'packages[0].versions[1]'],
    ['a v-prefixed version', (d: any) => { d.packages[0].versions = ['v1.3.8']; }, 'packages[0].versions[0]'],
    ['deprecated not an array', (d: any) => { d.packages[0].deprecated = '*'; }, 'packages[0].deprecated'],
    ['nodeEngines not an object', (d: any) => { d.packages[0].nodeEngines = ['>=1']; }, 'packages[0].nodeEngines'],
    ['an invalid nodeEngines range', (d: any) => { d.packages[1].nodeEngines['4.17.1'] = 'lots'; }, 'packages[1].nodeEngines["4.17.1"]'],
    ['an unknown package key', (d: any) => { d.packages[0].tags = ['x']; }, 'packages[0]'],
    ['notes that is not text', (d: any) => { d.packages[0].notes = { a: 1 }; }, 'packages[0].notes'],
    ['the root as an array', () => [], '$'],
    ['exportedBy with a space', (d: any) => { d.exportedBy = 'a b'; }, 'exportedBy'],
  ])('also invalid: %s', (_n, edit, errPath) => expectError(edit, errPath));

  it('an empty versions array is valid ("known, no versions allowed"); packages may be empty; deprecated and nodeEngines are optional', () => {
    expect(validateCatalog({ schema: 1, exportedAt: '2026-09-01T00:00:00+02:00', packages: [{ name: 'a', versions: [] }, { name: '@s/b', versions: ['1.0.0'] }] })).toEqual([]);
    expect(validateCatalog({ schema: 1, exportedAt: '2026-09-01T00:00:00Z', packages: [] })).toEqual([]);
  });

  it('errors are capped so a broken 20 000-package export does not print 20 000 lines', () => {
    const doc = { schema: 1, exportedAt: '2026-09-01T00:00:00Z', packages: Array.from({ length: 1000 }, () => ({ name: 'BAD', versions: [] })) };
    const issues = validateCatalog(doc);
    expect(issues.length).toBeLessThanOrEqual(201);
    expect(issues[issues.length - 1]!.message).toContain('more errors');
  });

  it('safeName prints short identifiers only', () => {
    expect(safeName('token')).toBe('token');
    expect(safeName(FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E)).toBe('<name withheld>');
    expect(safeName('a'.repeat(41))).toBe('<name withheld>');
    expect(safeName('x y')).toBe('<name withheld>');
  });
});

describe('F3-A35 template', () => {
  it('prints a catalog (no file access) that passes validate-catalog', async () => {
    const r = await leapCli(['leap', 'template']);
    expect(r.exitCode).toBe(0);
    const doc = JSON.parse(r.stdout);
    expect(validateCatalog(doc)).toEqual([]);
    const file = writeJson(path.join(tempDir('nx-leap-'), 'template.json'), doc);
    expect(await validate(file)).toMatchObject({ exit: 0, out: { valid: true, packages: doc.packages.length } });
    expect(doc).toEqual(catalogTemplate());
  });

  it('is deterministic and opens no file at all', async () => {
    const spy = createFsSpy();
    let a, b;
    try { a = await leapCli(['leap', 'template']); b = await leapCli(['leap', 'template']); } finally { spy.restore(); }
    expect(b.stdout).toBe(a.stdout);
    expect(spy.calls).toEqual([]);
  });

  it('a template catalog works with leap check', async () => {
    const file = writeJson(path.join(tempDir('nx-leap-'), 't.json'), catalogTemplate());
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', file, '--leap-host', HOST, '--now', '2026-09-02T00:00:00Z']);
    expect(jsonOf(r).catalog).toMatchObject({ packageCount: 3, stale: false });
  });
});

describe('catalog loading', () => {
  it('buildCatalog and loadCatalog index versions, deprecations and the date', () => {
    const c = loadCatalog(CATALOG);
    expect(c).toMatchObject({ file: 'leap-catalog.json', exportedAt: '2026-09-01T00:00:00Z', packageCount: 5, exportedAtMs: Date.parse('2026-09-01T00:00:00Z') });
    expect(c.packages.get('left-pad')).toMatchObject({ deprecatedAll: true });
    expect([...c.packages.get('express')!.versions]).toEqual(['4.17.1', '4.18.2', '4.21.2']);
    expect(buildCatalog({ exportedAt: '2026-09-01T00:00:00Z', packages: [{ name: 'a', versions: ['1.0.0', '2.0.0'], deprecated: ['1.0.0'] }] }, '/x/y.json').packages.get('a')!.deprecated.has('1.0.0')).toBe(true);
  });

  it('notes are read but never output: a note with a seed does not reach stdout or the out file', async () => {
    const cat = catalogFile((d) => { d.notes = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E; d.packages[1].notes = `${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E} free text`; });
    const out = path.join(tempDir('nx-leap-out-'), 'o.json');
    const r = await leapCli(['leap', 'check', nodeService(), '--catalog', cat, '--leap-host', HOST, '--now', NOW, '--out', out]);
    expect(r.exitCode).toBe(1);
    expect(seedsIn({ s: r.stdout, o: readFileSync(out, 'utf8') })).toEqual([]);
  });

  it('F3-A34 a 20 000-package catalog loads in under 2 s and 500 lockfile entries check in under 5 s', async () => {
    const packages = Array.from({ length: 20000 }, (_v, i) => ({ name: `pkg-${i}`, versions: ['1.0.0', '1.1.0', '2.0.0'], deprecated: i % 7 === 0 ? ['1.0.0'] : [], nodeEngines: { '1.0.0': '>=12' } }));
    const file = writeJson(path.join(tempDir('nx-leap-'), 'big.json'), { schema: 1, registry: 'LEAP', exportedAt: '2026-09-01T00:00:00Z', packages });
    const t0 = Date.now();
    expect(loadCatalog(file).packageCount).toBe(20000);
    expect(Date.now() - t0).toBeLessThan(2000);
    const lockPkgs = Array.from({ length: 500 }, (_v, i) => ({ name: `pkg-${i * 3}`, version: '1.1.0' }));
    const dir = generatedService({ lockfileVersion: 3, deps: Object.fromEntries(lockPkgs.slice(0, 50).map((p) => [p.name, '1.1.0'])), packages: lockPkgs });
    const t1 = Date.now();
    const r = await leapCli(['leap', 'check', dir, '--catalog', file, '--leap-host', HOST, '--now', NOW]);
    expect(Date.now() - t1).toBeLessThan(5000);
    expect(r.exitCode).toBe(0);
    expect(jsonOf(r).summary.checked).toBe(500);
  });
});

describe('F3-A32 adaptDependencyCompat', () => {
  const real = readJson(path.join(REPO_ROOT, 'data', 'dependency-compat.json'));
  const pick = (...names: string[]): any[] => names.map((n) => real.records.find((r: any) => r.name === n));
  const adapt = (records: unknown[]): Record<string, any> => Object.fromEntries(adaptDependencyCompat({ schemaVersion: '1.0.0', records }).entries.map((e) => [e.name, e]));

  it('a 3-record excerpt of the real file: supported -> works; verify stays unknown; blocker -> breaks; the evidence level is carried', () => {
    const a = adapt(pick('express', '@nestjs/core', 'node-sass'));
    expect(a.express.ranges).toEqual([{ range: '>=5.0.0', node24: 'works', recommendedTarget: null }, { range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['@nestjs/core'].ranges).toEqual([{ range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['node-sass'].ranges).toEqual([{ range: '*', node24: 'breaks', recommendedTarget: null }]);
    expect(a.express.evidence).toBe('verified-from-vendor');
    expect(a['@nestjs/core'].evidence).toBe('verified-from-registry-metadata');
    expect(a['node-sass'].source).toBe('dependency-compat');
  });

  it('upgrade -> needs-upgrade; the first matching range wins per installed version (oracledb)', () => {
    const db = adaptDependencyCompat({ schemaVersion: '1.0.0', records: pick('oracledb') });
    const entries = new Map(db.entries.map((e) => [e.name, e]));
    const look = (v: string) => lookupDepdb({ file: 'x', format: 'dependency-compat', entryCount: 1, entries }, 'oracledb', v).match?.node24;
    expect(look('5.5.0')).toBe('needs-upgrade');
    expect(look('6.10.0')).toBe('unknown');
    expect(look('7.1.0')).toBe('unknown');
  });

  it('the SPEC 3.3 record shape: ok -> works, unknown stays unknown, not-applicable -> unknown, broken and not-supported -> breaks', () => {
    const a = adapt([
      { name: 'a-ok', node24Support: 'ok', evidenceLevel: 'verified-from-vendor' },
      { name: 'a-unknown', node24Support: 'unknown', evidenceLevel: 'unknown' },
      { name: 'a-na', node24Support: 'not-applicable' },
      { name: 'a-broken', node24Support: 'broken' },
      { name: 'a-ns', node24Support: 'not-supported' },
    ]);
    expect(a['a-ok'].ranges).toEqual([{ range: '*', node24: 'works', recommendedTarget: null }]);
    expect(a['a-unknown'].ranges[0].node24).toBe('unknown');
    expect(a['a-na'].ranges[0].node24).toBe('unknown');
    expect(a['a-broken'].ranges[0].node24).toBe('breaks');
    expect(a['a-ns'].ranges[0].node24).toBe('breaks');
    expect(a['a-na'].evidence).toBe('unknown');
  });

  it('the SPEC 3.3 minVersion rules: partial -> needs-upgrade below the version, else unknown; registry-engines-admits-only -> no recommendation and unknown', () => {
    const a = adapt([
      { name: 'p-min', node24Support: 'partial', minVersionByNode: { node24: { version: '3.2.0', basis: 'vendor-doc' } } },
      { name: 'p-none', node24Support: 'partial' },
      { name: 'ok-admits', node24Support: 'ok', minVersionByNode: { node24: { version: '2.0.0', basis: 'registry-engines-admits-only' } } },
      { name: 'ok-min', node24Support: 'ok', minVersionByNode: { node24: { version: '2.0.0', basis: 'ci-matrix' } } },
      { name: 'p-admits', node24Support: 'partial', minVersionByNode: { node24: { version: '2.0.0', basis: 'registry-engines-admits-only' } } },
    ]);
    expect(a['p-min'].ranges).toEqual([{ range: '<3.2.0', node24: 'needs-upgrade', recommendedTarget: '3.2.0' }, { range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['p-none'].ranges).toEqual([{ range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['ok-admits'].ranges).toEqual([{ range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['p-admits'].ranges).toEqual([{ range: '*', node24: 'unknown', recommendedTarget: null }]);
    expect(a['ok-min'].ranges).toEqual([{ range: '*', node24: 'works', recommendedTarget: '2.0.0' }]);
  });

  it('a record without a usable name is skipped with an issue; a file that is not a 1.x compat database yields nothing', () => {
    const r = adaptDependencyCompat({ schemaVersion: '1.0.0', records: [{ node24Support: 'ok' }, { name: 'A B', node24Support: 'ok' }, { name: 'ok-one', node24Support: 'ok' }, { name: 'ok-one', node24Support: 'ok' }] });
    expect(r.entries.map((e) => e.name)).toEqual(['ok-one']);
    expect(r.issues.map((i) => i.path)).toEqual(['records[0].name', 'records[1].name', 'records[3].name']);
    expect(adaptDependencyCompat({ schemaVersion: '2.0.0', records: [] }).entries).toEqual([]);
    expect(adaptDependencyCompat(null).issues).toHaveLength(1);
  });

  it('the real data/dependency-compat.json loads as a --depdb (all 200 records) and reports its evidence levels', () => {
    const db = loadDepdb(path.join(REPO_ROOT, 'data', 'dependency-compat.json'));
    expect(db.format).toBe('dependency-compat');
    expect(db.entryCount).toBe(200);
  });

  it('lookupDepdb: no entry, no installed version and a version that matches no range all give no match', () => {
    const db = loadDepdb(DEPDB);
    expect(lookupDepdb(db, 'unknown-pkg', '1.0.0')).toEqual({ entryPresent: false, match: null });
    expect(lookupDepdb(db, 'express', null)).toEqual({ entryPresent: true, match: null });
    expect(lookupDepdb(db, 'express', 'not-a-version')).toEqual({ entryPresent: true, match: null });
    expect(lookupDepdb(db, 'express', '4.17.1').match).toEqual({ node24: 'needs-upgrade', recommendedTarget: '4.21.2', evidence: 'declared-engines' });
    expect(lookupDepdb(db, 'express', '4.21.2').match?.node24).toBe('works');
    expect(lookupDepdb(db, 'express', '5.0.0').match).toBeNull();
  });
});

describe('the resolved host-class reader (src/leap/resolved.ts)', () => {
  const none = new Set<string>();
  const leap = new Set([HOST]);

  it('classifies by host name only; a public registry is recognised without configuration', () => {
    expect(classifyResolved(`https://${HOST}/r/a.tgz`, leap)).toBe('leap');
    expect(classifyResolved('https://registry.npmjs.org/a/-/a-1.tgz', none)).toBe('public-npm');
    expect(classifyResolved('https://registry.yarnpkg.com/a/-/a-1.tgz', leap)).toBe('public-npm');
    expect(classifyResolved('https://REGISTRY.NPMJS.ORG/a', leap)).toBe('public-npm');
    expect(classifyResolved('https://other.example.invalid/a.tgz', leap)).toBe('other');
    expect(classifyResolved(`https://${HOST}/r/a.tgz`, none)).toBe('unknown');
    expect(classifyResolved(`https://${HOST}:8443/r/a.tgz`, leap)).toBe('leap');
    expect(classifyResolved(`http://user:pw@${HOST}/r/a.tgz`, leap)).toBe('leap');
  });

  it('absent, empty or non-URL values are unknown; git, file and other schemes are other', () => {
    for (const v of [undefined, null, '', '  ', 'not a url', 42, {}]) expect(classifyResolved(v, leap)).toBe('unknown');
    for (const v of ['git+ssh://git@h.invalid/x.git', 'git+https://h.invalid/x.git', 'git://h.invalid/x.git', 'file:../x', 'github:o/r', 'ftp://h.invalid/x', 'ssh://h.invalid/x', 'link:../x']) expect(classifyResolved(v, leap)).toBe('other');
  });

  it('normaliseLeapHost takes a host or a registry URL and lower-cases it', () => {
    expect(normaliseLeapHost('Leap.Example.Invalid')).toBe(HOST);
    expect(normaliseLeapHost('https://leap.example.invalid/repository/npm/')).toBe(HOST);
    expect(normaliseLeapHost('leap.example.invalid:8443')).toBe(HOST);
    for (const bad of ['', ' ', 'a b', 'http://']) expect(normaliseLeapHost(bad)).toBeNull();
  });

  it('readResolvedHosts keys match the lockfile keys of readLockfile (v1 nested, v3 flat) and never expose a URL', () => {
    const v1 = generatedService({ packages: [{ name: 'a', version: '1.0.0' }, { name: 'b', version: '1.0.0', nestedIn: 'a', resolved: 'https://registry.npmjs.org/b/-/b-1.tgz' }] });
    expect([...readResolvedHosts(v1, leap)]).toEqual([['node_modules/a', 'leap'], ['node_modules/a/node_modules/b', 'public-npm']]);
    const v3 = generatedService({ lockfileVersion: 3, packages: [{ name: 'a', version: '1.0.0' }, { name: 'b', version: '1.0.0', nestedIn: 'a', resolved: null }] });
    expect([...readResolvedHosts(v3, leap)]).toEqual([['node_modules/a', 'leap'], ['node_modules/a/node_modules/b', 'unknown']]);
    for (const v of readResolvedHosts(nodeService(), leap).values()) expect(['leap', 'public-npm', 'other', 'unknown']).toContain(v);
  });

  it('a lockfile with a BOM is read; a missing or broken lockfile throws', () => {
    const dir = generatedService({ packages: [{ name: 'a', version: '1.0.0' }] });
    const lock = path.join(dir, 'package-lock.json');
    writeFileSync(lock, '\uFEFF' + readFileSync(lock, 'utf8'));
    expect(readResolvedHosts(dir, leap).get('node_modules/a')).toBe('leap');
    expect(() => readResolvedHosts(generatedService({ noLock: true, packages: [] }), leap)).toThrow(/no package-lock.json/);
    writeFileSync(lock, '{');
    expect(() => readResolvedHosts(dir, leap)).toThrow(/not valid JSON/);
  });
});

describe('age helpers', () => {
  it('parseIsoInstant accepts Z and offsets and rejects impossible values', () => {
    expect(parseIsoInstant('2026-09-01T00:00:00Z')).toBe(Date.parse('2026-09-01T00:00:00Z'));
    expect(parseIsoInstant('2026-09-01T02:00:00+02:00')).toBe(Date.parse('2026-09-01T00:00:00Z'));
    expect(parseIsoInstant('2024-02-29T00:00:00Z')).not.toBeNull();
    for (const bad of ['2026-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-09-01', '2026-09-01T24:00:00Z', '2026-09-01T00:00:00+25:00', 'x', 5, null, undefined]) expect(parseIsoInstant(bad)).toBeNull();
  });

  it('freshness: floor of whole days, exclusive limit, future export', () => {
    const t = Date.parse('2026-09-01T00:00:00Z');
    expect(freshness(t, t + 29.9 * 86400000, 30)).toEqual({ ageDays: 29, stale: false, future: false });
    expect(freshness(t, t + 30 * 86400000, 30)).toEqual({ ageDays: 30, stale: false, future: false });
    expect(freshness(t, t + 31 * 86400000, 30)).toEqual({ ageDays: 31, stale: true, future: false });
    expect(freshness(t, t - 1, 30)).toEqual({ ageDays: null, stale: false, future: true });
    expect(freshness(t, t + 5 * 86400000, 0)).toMatchObject({ stale: true });
  });
});

describe('leap command help', () => {
  it('lists the three subcommands and every flag of SPEC 3.4', async () => {
    const r = await leapCli(['leap', '--help']);
    for (const w of ['check', 'validate-catalog', 'template']) expect(r.stdout).toContain(w);
    const c = await leapCli(['leap', 'check', '--help']);
    for (const f of ['--catalog', '--depdb', '--leap-host', '--target', '--max-age-days', '--now', '--fail-on', '--out', '--format']) expect(c.stdout).toContain(f);
    expect((await check(nodeService(), ['--definitely-not-a-flag'])).exitCode).toBe(2);
  });
});
