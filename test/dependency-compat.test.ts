import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildCompatSection, enginesExcludeNode24, evaluateInstance, lintCompatRules, loadCompat, platformParent, staleness, type CompatFinding, type Verdict } from '../src/core/dependency-compat.js';
import { analyseLockfile } from '../src/commands/deps.js';
import { NATIVE_HINTS } from '../src/scanner/index.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const loaded = loadCompat();
const CHECKED = new Date('2026-11-28T00:00:00Z');
const day = (n: number) => new Date(CHECKED.getTime() + n * 864e5);
const evalOne = (name: string, version: string | null, extra: { enginesNode?: string | null; hasInstallScript?: boolean; today?: Date } = {}): CompatFinding =>
  evaluateInstance(loaded, { name, version, path: 'node_modules/' + name, hasInstallScript: extra.hasInstallScript ?? false, enginesNode: extra.enginesNode ?? null }, staleness(loaded.db.checkedOn, extra.today ?? CHECKED), NATIVE_HINTS);

function lockOf(packages: Record<string, unknown>): string {
  return JSON.stringify({ lockfileVersion: 3, packages });
}
function withDb(mutate: (db: any) => void): string {
  const db = JSON.parse(readFileSync(new URL('../data/dependency-compat.json', import.meta.url), 'utf8'));
  mutate(db);
  const dir = makeDir({ 'db.json': JSON.stringify(db) });
  return path.join(dir, 'db.json');
}

describe('dependency database: data and schema (T30)', () => {
  it('the built-in file validates and says when it was checked', () => {
    expect(loaded.db.records.length).toBe(200);
    expect(loaded.db.checkedOn).toBe('2026-11-28');
    expect(loaded.db.schemaVersion).toMatch(/^1\./);
    expect(loaded.db.statusDisclaimer).toMatch(/^UNKNOWN MEANS UNKNOWN/);
    expect(loaded.source).toBe('built-in');
  });
  it('unknown stays unknown: no record with node24Support unknown has a supported rule', () => {
    for (const r of loaded.db.records) {
      if (r.node24Support === 'unknown') expect(r.nexusMatchRules.some((x) => x.verdict === 'supported'), r.name).toBe(false);
    }
  });
  it('every supported rule rests on vendor evidence or an engines range that names Node 24, with at least one evidence item', () => {
    for (const r of loaded.db.records) {
      if (!r.nexusMatchRules.some((x) => x.verdict === 'supported')) continue;
      expect(r.evidenceLevel === 'verified-from-vendor' || r.node24Basis === 'registry-engines-names-node', r.name).toBe(true);
      expect(r.node24Evidence.length, r.name).toBeGreaterThan(0);
    }
  });
  it('every evidence URL is https, except one empirical result that points into the research folder', () => {
    const odd: string[] = [];
    for (const r of loaded.db.records) for (const e of r.node24Evidence) if (!e.url.startsWith('https://')) odd.push(`${r.name}:${r.evidenceLevel}`);
    expect(odd).toEqual(['continuation-local-storage:verified-empirical']);
  });
  it('refuses a file that fails the schema, naming the JSON path and never the content', () => {
    const cases: Array<[string, (db: any) => void, RegExp]> = [
      ['schema major 2', (db) => { db.schemaVersion = '2.0.0'; }, /schemaVersion/],
      ['bad range', (db) => { db.records[0].nexusMatchRules[0].range = 'not a range'; }, /nexusMatchRules/],
      ['duplicate name', (db) => { db.records[1].name = db.records[0].name; }, /duplicate record/],
      ['supported rule on unknown evidence', (db) => { const r = db.records.find((x: any) => x.node24Support === 'unknown'); r.nexusMatchRules.unshift({ range: '*', verdict: 'supported', reason: 'x' }); }, /supported rule needs/],
      ['verdict without evidence', (db) => { const r = db.records.find((x: any) => x.node24Support === 'ok'); r.node24Evidence = []; }, /needs node24Evidence/],
      ['http evidence url', (db) => { const r = db.records.find((x: any) => x.node24Support === 'ok'); r.node24Evidence[0].url = 'http://example.test/x'; }, /must be https/],
      ['no records', (db) => { db.records = []; }, /records/],
      ['missing field', (db) => { delete db.records[0].risk; }, /risk/],
    ];
    for (const [name, mutate, re] of cases) expect(() => loadCompat(withDb(mutate)), name).toThrow(re);
  });
  it('a missing file and a non-JSON file are refused with a short message', () => {
    expect(() => loadCompat('/nonexistent/nope.json')).toThrow(/not found/);
    const dir = makeDir({ 'x.json': '{nope' });
    expect(() => loadCompat(path.join(dir, 'x.json'))).toThrow(/not readable valid JSON/);
  });
  it('the override file is used when it is valid', () => {
    const file = withDb((db) => { db.records[0].name = 'my-own-record'; });
    const l = loadCompat(file);
    expect(l.index.has('my-own-record')).toBe(true);
    expect(l.source).toBe(path.resolve(file));
  });
});

describe('dependency database: every example verdict of watchlist-patterns.md (T30)', () => {
  // The same 35 name@version pairs and verdicts as research/dependency-db/tools/match-example.mjs printed on 2026-11-28 (watchlist-patterns.md section 3 table).
  const expected: Array<[string, string, Verdict]> = [
    ['newrelic', '11.23.2', 'upgrade'], ['newrelic', '12.23.0', 'supported'], ['newrelic', '14.13.0', 'supported'],
    ['mongodb', '6.22.0', 'upgrade'], ['mongodb', '7.0.0', 'supported'],
    ['bcrypt', '3.0.8', 'blocker'], ['bcrypt', '5.1.1', 'upgrade'], ['bcrypt', '6.0.0', 'verify'],
    ['webpack', '4.47.0', 'blocker'], ['webpack', '5.60.0', 'blocker'], ['webpack', '5.113.0', 'verify'],
    ['appdynamics', '24.12.0', 'upgrade'], ['appdynamics', '25.12.1', 'supported'],
    ['node-sass', '9.0.0', 'blocker'], ['fibers', '5.0.3', 'blocker'],
    ['ibm_db', '3.2.5', 'upgrade'], ['ibm_db', '4.1.1', 'supported'],
    ['oracledb', '5.5.0', 'upgrade'], ['oracledb', '6.10.0', 'verify'], ['oracledb', '26.0.0', 'verify'],
    ['canvas', '3.1.0', 'upgrade'], ['canvas', '3.2.3', 'supported'],
    ['better-sqlite3', '11.10.0', 'upgrade'], ['better-sqlite3', '12.1.0', 'supported'],
    ['@sentry/node', '7.120.4', 'upgrade'], ['@sentry/node', '9.18.0', 'supported'],
    ['passport-saml', '3.2.4', 'replace'],
    ['express', '4.22.3', 'verify'], ['express', '5.3.0', 'supported'], ['express', '6.0.0', 'verify'],
    ['kerberos', '1.1.7', 'blocker'], ['kerberos', '2.2.2', 'upgrade'],
    ['mocha', '10.8.2', 'verify'], ['mocha', '11.7.2', 'supported'],
    ['some-unknown-lib', '1.0.0', 'unknown-package'],
  ];
  it('has all 35 examples', () => expect(expected.length).toBe(35));
  for (const [name, version, verdict] of expected) {
    it(`${name}@${version} -> ${verdict}`, () => {
      const f = evalOne(name, version);
      expect(f.verdict).toBe(verdict);
      if (f.source === 'database') {
        // Always evidence and a date: a verdict without a link and a date must not be shown.
        expect(f.evidence).toMatch(/^https:\/\//);
        expect(f.databaseCheckedOn).toBe('2026-11-28');
      }
    });
  }
  it('the reasons carry the point of the example', () => {
    expect(evalOne('express', '6.0.0').reason).toMatch(/newer than the newest version the database checked \(5\.3\.0\)/);
    expect(evalOne('appdynamics', '25.12.1').reason).toMatch(/contradiction/);
    expect(evalOne('bcrypt', '6.0.0').reason).toMatch(/no Node 24 statement/);
    expect(evalOne('webpack', '4.47.0').reason).toMatch(/ERR_OSSL_EVP_UNSUPPORTED/);
  });
});

describe('dependency database: staleness (T30)', () => {
  it('0, 31, 91 and 181 days -> fresh, warn, degrade, fail (the research examples), with exact boundaries', () => {
    const lv = (n: number) => staleness('2026-11-28', day(n)).level;
    expect([0, 31, 91, 181].map(lv)).toEqual(['fresh', 'warn', 'degrade', 'fail']);
    expect([30, 31, 90, 91, 180, 181].map(lv)).toEqual(['fresh', 'warn', 'warn', 'degrade', 'degrade', 'fail']);
  });
  it('a clock before the data, or an unreadable date, is not-evaluated (never guessed)', () => {
    expect(staleness('2026-11-28', day(-1))).toMatchObject({ level: 'not-evaluated', ageDays: null });
    expect(staleness('garbage', CHECKED).level).toBe('not-evaluated');
  });
  it('past 90 days a supported verdict drops to verify and says why; blocker, upgrade and replace stay', () => {
    const d = day(100);
    const f = evalOne('express', '5.3.0', { today: d });
    expect(f.verdict).toBe('verify');
    expect(f.reason).toMatch(/^database is 100 days old; /);
    expect(evalOne('bcrypt', '3.0.8', { today: d }).verdict).toBe('blocker');
    expect(evalOne('bcrypt', '5.1.1', { today: d }).verdict).toBe('upgrade');
    expect(evalOne('passport-saml', '3.2.4', { today: d }).verdict).toBe('replace');
  });
  it('at 30 days or less nothing changes', () => expect(evalOne('express', '5.3.0', { today: day(30) }).verdict).toBe('supported'));
});

describe('dependency database: guards (T30)', () => {
  it('a vendor statement beats a registry engines range that excludes Node 24, and both are shown', () => {
    const f = evalOne('appdynamics', '25.12.1', { enginesNode: '>=14 <24' });
    expect(f.verdict).toBe('supported');
    expect(f.contradiction).toMatch(/excludes Node 24/);
    expect(f.contradiction).toMatch(/vendor statement wins/);
  });
  it('a verify verdict becomes upgrade when the lockfile engines exclude Node 24 (engines only add findings)', () => {
    const f = evalOne('bcrypt', '6.0.0', { enginesNode: '>=14 <24' });
    expect(f.verdict).toBe('upgrade');
    expect(f.reason).toMatch(/excludes Node 24/);
  });
  it('an unknown package is never supported: UNPROVEN, with or without install scripts', () => {
    const plain = evalOne('left-pad-ish', '1.0.0');
    expect(plain).toMatchObject({ verdict: 'unknown-package', confidence: 'UNPROVEN', source: 'generic', evidence: null });
    expect(plain.reason).toMatch(/not evaluated/);
    expect(evalOne('left-pad-ish', '1.0.0', { hasInstallScript: true }).reason).toMatch(/allowScripts/);
    expect(evalOne('left-pad-ish', '1.0.0', { enginesNode: '^18' })).toMatchObject({ verdict: 'upgrade', confidence: 'REVIEW' });
    expect(evalOne('left-pad-ish', '1.0.0', { enginesNode: '>=18' }).verdict).toBe('unknown-package');
  });
  it('an unknown package that is a native hint is verify', () => {
    expect(evalOne('farmhash-lookalike', '1.0.0').verdict).toBe('unknown-package');
    expect(evalOne('lz4', '0.6.5').verdict).toBe('verify'); // lz4 is in the database: rule-based, still never supported
    expect(evaluateInstance(loaded, { name: 'node-expat', version: '2.4.0', path: 'node_modules/node-expat', hasInstallScript: true, enginesNode: null }, staleness('2026-11-28', CHECKED), [...NATIVE_HINTS, 'zzz-native'])).toBeTruthy();
    expect(evaluateInstance(loaded, { name: 'zzz-native', version: '1.0.0', path: 'node_modules/zzz-native', hasInstallScript: false, enginesNode: null }, staleness('2026-11-28', CHECKED), [...NATIVE_HINTS, 'zzz-native']).verdict).toBe('verify');
  });
  it('a git, file or tarball version cannot be range-matched: verify', () => {
    expect(evalOne('bcrypt', 'github:kelektiv/node.bcrypt.js#abc')).toMatchObject({ verdict: 'verify', confidence: 'REVIEW' });
    expect(evalOne('bcrypt', null).verdict).toBe('verify');
  });
  it('a prerelease is matched, not skipped', () => {
    expect(evalOne('express', '5.3.0-rc.1').verdict).not.toBe('unknown-package');
  });
  it('engines helper', () => {
    expect(enginesExcludeNode24('>=12 <20')).toBe(true);
    expect(enginesExcludeNode24('^18 || ^20 || >=22')).toBe(false);
    expect(enginesExcludeNode24('nonsense')).toBe(false);
    expect(enginesExcludeNode24(null)).toBe(false);
  });
  it('platform sub-packages map to their parent, narrowly', () => {
    expect(platformParent('@esbuild/linux-x64')).toBe('esbuild');
    expect(platformParent('@img/sharp-linux-x64')).toBe('sharp');
    expect(platformParent('@rollup/rollup-darwin-arm64')).toBe('rollup');
    expect(platformParent('@napi-rs/snappy-linux-x64-gnu')).toBe('snappy');
    expect(platformParent('@napi-rs/canvas')).toBeNull();
    expect(platformParent('esbuild')).toBeNull();
  });
});

describe('nexus deps with the database (T30)', () => {
  const lock = lockOf({
    '': { dependencies: { bcrypt: '^3.0.8', express: '^5.3.0', unknownlib: '1.0.0' }, devDependencies: { webpack: '4.47.0' } },
    'node_modules/bcrypt': { version: '3.0.8', hasInstallScript: true },
    'node_modules/express': { version: '5.3.0' },
    'node_modules/webpack': { version: '4.47.0', dev: true },
    'node_modules/unknownlib': { version: '1.0.0' },
    'node_modules/needs-build': { version: '1.0.0', hasInstallScript: true },
    'node_modules/@esbuild/linux-x64': { version: '0.25.0' },
    'node_modules/aliased': { name: 'express', version: '4.22.3' },
    'node_modules/a/node_modules/express': { version: '4.22.3' },
    'packages/api': { version: '1.0.0' },
    'node_modules/linked': { link: true, resolved: 'packages/api' },
  });
  const dir = () => makeDir({ 'package-lock.json': lock });
  const report = () => analyseLockfile(dir(), 24, { today: CHECKED });

  it('reports verdicts per instance with evidence and date, keeping existing fields', () => {
    const r = report();
    expect(r.compat.evaluated).toBe(true);
    expect(r.compat.database).toMatchObject({ checkedOn: '2026-11-28', staleness: 'fresh', stale: false, file: 'built-in' });
    const byPath = new Map(r.compat.findings!.map((f) => [`${f.package}@${f.version} ${f.path}`, f]));
    expect(byPath.get('bcrypt@3.0.8 node_modules/bcrypt')!.verdict).toBe('blocker');
    expect(byPath.get('webpack@4.47.0 node_modules/webpack')!.verdict).toBe('blocker');
    expect(r.compat.findings![0]!.verdict).toBe('blocker'); // worst first
    expect(r.packageCount).toBeGreaterThan(0);
    expect(r.enginesNote).toMatch(/declared, not proven/);
  });
  it('matches an alias on the real package name and keeps both instances of a package', () => {
    const f = report().compat.findings!.filter((x) => x.package === 'express' && x.version === '4.22.3');
    expect(f.map((x) => x.path).sort()).toEqual(['node_modules/a/node_modules/express', 'node_modules/aliased']);
    expect(f.every((x) => x.verdict === 'verify')).toBe(true);
  });
  it('supported instances are listed by name and version, not as findings', () => {
    const c = report().compat;
    expect(c.supported).toEqual(['express@5.3.0']);
    expect(c.findings!.some((x) => x.verdict === 'supported')).toBe(false);
  });
  it('workspace folders, links and platform sub-packages are not counted as unknown packages', () => {
    const c = report().compat;
    expect(c.coverage!.attributedToParent).toBe(1);
    const names = [...(c.findings ?? []).map((x) => x.package), ...(c.databaseMisses ?? []).map((x) => x.name)];
    expect(names).not.toContain('packages/api');
    expect(names).not.toContain('linked');
    expect(names).not.toContain('@esbuild/linux-x64');
  });
  it('coverage says how much was NOT evaluated', () => {
    const c = report().compat.coverage!;
    expect(c.lockedPackages).toBe(5); // bcrypt, express, webpack, unknownlib, needs-build (aliased -> express, a/.../express -> express)
    expect(c.covered).toBe(3);
    expect(c.notEvaluated).toBe(2);
    expect(c.percentCovered).toBe(60);
    expect(c.line).toBe('database covers 3 of 5 locked packages (60%); 2 not evaluated; 3 of 4 direct dependencies covered');
  });
  it('unknown packages are counted, only those with a signal are findings, and misses are listed for the next database build', () => {
    const c = report().compat;
    expect(c.counts!['unknown-package']).toBe(2);
    expect(c.findings!.filter((x) => x.verdict === 'unknown-package').map((x) => x.package)).toEqual(['needs-build']);
    expect(c.databaseMisses!.map((m) => m.name)).toEqual(['needs-build']);
    expect(c.findings!.find((x) => x.package === 'needs-build')).toMatchObject({ confidence: 'UNPROVEN', source: 'generic' });
  });
  it('lockfileVersion 1 is evaluated too (names and versions are enough)', () => {
    const d = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 1, dependencies: { bcrypt: { version: '3.0.8' }, express: { version: '5.3.0' } } }) });
    const c = analyseLockfile(d, 24, { today: CHECKED }).compat;
    expect(c.counts).toMatchObject({ blocker: 1, supported: 1 });
    expect(c.coverage!.directPackages).toBeNull();
  });
  it('another target than the database describes is not evaluated, with the reason', () => {
    const c = analyseLockfile(dir(), 22).compat;
    expect(c.evaluated).toBe(false);
    expect(c.reason).toMatch(/Node 24 only/);
  });
  it('an old database is flagged in the report and lowers supported to verify', () => {
    const c = analyseLockfile(dir(), 24, { today: day(100) }).compat;
    expect(c.database).toMatchObject({ staleness: 'degrade', stale: true, ageDays: 100 });
    expect(c.supported).toEqual([]);
    expect(c.findings!.some((x) => x.package === 'express' && x.version === '5.3.0' && x.verdict === 'verify')).toBe(true);
  });
  it('buildCompatSection with no entries is empty, not an error', () => {
    const c = buildCompatSection([], null, loaded, CHECKED, NATIVE_HINTS);
    expect(c.coverage!.lockedPackages).toBe(0);
    expect(c.coverage!.percentCovered).toBe(0);
  });

  describe('command line', () => {
    const run = (args: string[]) => capture(() => main(['node', 'nexus', 'deps', ...args]));
    it('prints the compat section; --today and --compat-file work', async () => {
      const d = dir();
      const r = await run([d, '--target', '24', '--today', '2026-11-28']);
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out).compat.database.staleness).toBe('fresh');
      const file = withDb((db) => { db.records = db.records.filter((x: any) => x.name === 'express'); });
      const o = JSON.parse((await run([d, '--target', '24', '--today', '2026-11-28', '--compat-file', file])).out);
      expect(o.compat.database.file).toBe(path.resolve(file));
      expect(o.compat.database.records).toBe(1);
      expect(o.compat.coverage.covered).toBe(1);
    });
    it('an invalid --compat-file exits 2 and prints nothing on stdout', async () => {
      const bad = withDb((db) => { db.schemaVersion = '9.0.0'; });
      const r = await run([dir(), '--target', '24', '--compat-file', bad]);
      expect(r.code).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toMatch(/^nexus: compat file failed validation/);
    });
    it('--strict exits 1 on a blocker or a database older than 180 days; --fail-on works by severity', async () => {
      const d = dir();
      expect((await run([d, '--target', '24', '--today', '2026-11-28'])).code).toBe(0);
      expect((await run([d, '--target', '24', '--today', '2026-11-28', '--strict'])).code).toBe(1); // bcrypt 3 is a blocker
      expect((await run([d, '--target', '24', '--today', '2026-11-28', '--fail-on', 'blocker'])).code).toBe(1);
      const clean = makeDir({ 'package-lock.json': lockOf({ '': {}, 'node_modules/express': { version: '5.3.0' } }) });
      expect((await run([clean, '--target', '24', '--today', '2026-11-28', '--strict'])).code).toBe(0);
      expect((await run([clean, '--target', '24', '--today', '2027-06-01', '--strict'])).code).toBe(1); // 185 days old
      expect((await run([clean, '--target', '24', '--today', '2026-11-28', '--fail-on', 'verify'])).code).toBe(0);
    });
    it('bad --today and bad --fail-on exit 2', async () => {
      const d = dir();
      expect((await run([d, '--target', '24', '--today', 'tomorrow'])).code).toBe(2);
      expect((await run([d, '--target', '24', '--fail-on', 'maybe'])).code).toBe(2);
    });
  });
});

describe('NATIVE_HINTS (T30)', () => {
  const added = ['@confluentinc/kafka-javascript', '@sentry/profiling-node', 'appdynamics', 'pg-native', 'bufferutil', 'utf-8-validate', 'fsevents', 're2', 'keytar', 'libxmljs', 'libxmljs2', 'lz4', 'zlib-sync', 'node-hid', 'usb', 'farmhash', 'iconv', 'heapdump', 'bignum', 'node-expat', 'oracle', 'newrelic', 'snappy', 'puppeteer', 'mongodb-memory-server', '@datadog/pprof', '@newrelic/fn-inspect'];
  it('has the 27 additions, once each', () => {
    for (const n of added) expect(NATIVE_HINTS.filter((x) => x === n).length, n).toBe(1);
    expect(new Set(NATIVE_HINTS).size).toBe(NATIVE_HINTS.length);
    expect(NATIVE_HINTS.length).toBe(24 + 27);
  });
  it('every addition that the database knows is native, optional-native or has install scripts', () => {
    for (const n of added) {
      const r = loaded.index.get(n);
      if (!r) continue; // @datadog/pprof and @newrelic/fn-inspect are named by the research as optional native parts of newrelic; they are not records
      expect(r.native.value !== 'no' || r.installScripts.hasInstallScript, n).toBe(true);
    }
    expect(['@datadog/pprof', '@newrelic/fn-inspect'].filter((n) => !loaded.index.has(n))).toEqual(['@datadog/pprof', '@newrelic/fn-inspect']);
  });
  it('nexus deps lists a locked hint', () => {
    const d = makeDir({ 'package-lock.json': lockOf({ '': {}, 'node_modules/keytar': { version: '7.9.0', hasInstallScript: true } }) });
    expect(analyseLockfile(d, 24, { today: CHECKED }).nativeHints).toEqual(['keytar']);
  });
});


// HC-02 / HC-04 (audit): no old release is reported "supported" without evidence for that release.
describe('dependency database: rule lint (HC-02, HC-04)', () => {
  const rec = (rules: Array<[string, string]>, latest = '2.0.0') => ({ name: 'x', latest: { version: latest }, nexusMatchRules: rules.map(([range, verdict]) => ({ range, verdict, reason: 'r' })) }) as any;
  it('a synthetic record [>=0.0.0 supported, * verify] fails the lint with dead-rule and supported-from-zero', () => {
    const p = lintCompatRules({ records: [rec([['>=0.0.0', 'supported'], ['*', 'verify']])] });
    expect(p.map((x) => x.code).sort()).toEqual(['dead-rule', 'supported-from-zero']);
    expect(p.find((x) => x.code === 'dead-rule')).toMatchObject({ name: 'x', ruleIndex: 1 });
  });
  it('a record [>=2.0.0 supported, * verify] passes; so does [<1.0.0 blocker, >=1.0.0 <2.0.0 verify, >=2.0.0 supported]', () => {
    expect(lintCompatRules({ records: [rec([['>=2.0.0', 'supported'], ['*', 'verify']])] })).toEqual([]);
    expect(lintCompatRules({ records: [rec([['<1.0.0', 'blocker'], ['>=1.0.0 <2.0.0', 'verify'], ['>=2.0.0', 'supported']])] })).toEqual([]);
  });
  it('a duplicated rule is dead', () => {
    expect(lintCompatRules({ records: [rec([['>=2.0.0', 'supported'], ['>=2.1.0', 'supported'], ['*', 'verify']])] }).map((x) => [x.code, x.ruleIndex])).toEqual([['dead-rule', 1]]);
  });
  it('the built-in database has no dead rule and no record that is supported from 0.0.1', () => {
    expect(lintCompatRules(loaded.db)).toEqual([]);
  });
  it('sharp@0.20.3, argon2@0.28.0 and node-forge@1.0.0 are verify, not supported (the audit cases)', () => {
    expect(evalOne('sharp', '0.20.3').verdict).toBe('verify');
    expect(evalOne('argon2', '0.28.0').verdict).toBe('verify');
    expect(evalOne('node-forge', '1.0.0').verdict).toBe('verify');
  });
  it('every one of the 11 audited records: the latest version is still supported, the first release of the line below is verify', () => {
    const names = ['argon2', 'sharp', 'pdfkit', 'libxmljs2', 'iconv-lite', 'node-forge', 'ssh2', 'typeorm', 're2', 'express-session', '@opentelemetry/sdk-node'];
    for (const n of names) {
      const r = loaded.index.get(n)!;
      expect(evalOne(n, r.latest.version).verdict, `${n}@${r.latest.version}`).toBe('supported');
      if (n !== '@opentelemetry/sdk-node') expect(evalOne(n, '0.0.1').verdict, `${n}@0.0.1`).toBe('verify');
    }
  });
  it('the first rule never starts below the latest release line for the ten records whose evidence is the CI of the latest line', () => {
    for (const n of ['argon2', 'sharp', 'pdfkit', 'libxmljs2', 'iconv-lite', 'node-forge', 'ssh2', 'typeorm', 're2', 'express-session']) {
      const r = loaded.index.get(n)!;
      const [maj, min] = r.latest.version.split('.');
      expect(r.nexusMatchRules[0]!.range, n).toMatch(new RegExp(`^>=${maj}\\.${min}\\.0$`));
    }
  });
});
