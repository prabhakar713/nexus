import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { containsCanary } from '../core/egress.js';
import { TARGET_MAJOR } from '../core/target.js';
import { decideVerdict, readLockfile, type LockPackage, type Verdict } from '../core/p3-compat.js';
import { DEFAULT_MAX_AGE_DAYS, freshness, parseIsoInstant } from './age.js';
import { loadCatalog, NPM_NAME_RE, type Catalog } from './catalog.js';
import { lookupDepdb, loadDepdb, type Depdb } from './depdb.js';
import { LeapError, stripBom } from './errors.js';
import { normaliseLeapHost, readResolvedHosts, type HostClass } from './resolved.js';

/**
 * `nexus leap check` and the helper behind `nexus deps --leap` (T43, SPEC 3.5). Offline and read-only: the catalog and the dependency database are
 * files, the lockfile is read through `readLockfile` plus the separate `resolved` host-class reader, and `<dir>/.npmrc` is only looked at with
 * lstat (never opened). Output carries host classes and booleans only: no URL, no integrity value, no registry host taken from a file.
 */

export type YesNo = 'yes' | 'no';
export type YesNoUnknown = 'yes' | 'no' | 'unknown';
export type DepVerdict = 'ok' | 'review' | 'blocked' | 'unknown';

export interface LeapEntry {
  name: string;
  installed: string | null;
  direct: boolean;
  dev: boolean | null;
  hostClass: HostClass;
  inCatalog: YesNo;
  installedInLeap: YesNo;
  recommendedTarget: string | null;
  targetInLeap: YesNoUnknown;
  deprecatedInstalled: YesNoUnknown;
  verdict: DepVerdict;
  reasons: string[];
  info: string[];
}

export interface LeapOptions {
  catalog: string;
  depdb?: string;
  /** Host names or registry URLs; values are never echoed. */
  leapHosts?: readonly string[];
  /** Target Node major (default 24). */
  target?: number;
  maxAgeDays?: number;
  now?: Date;
}

export interface LeapWarning { code: string; detail?: Record<string, unknown> }
export interface LeapNote { code: string }
export interface LeapSummary { checked: number; direct: number; transitive: number; verdicts: Record<DepVerdict, number> }

export interface LeapAnalysis {
  catalog: { file: string; exportedAt: string; ageDays: number | null; maxAgeDays: number; stale: boolean; packageCount: number };
  depdb: { file: string; entryCount: number } | null;
  dependencies: LeapEntry[];
  summary: LeapSummary;
  warnings: LeapWarning[];
  notes: LeapNote[];
  verdict: Verdict;
  complete: boolean;
}

export interface FullAnalysis extends LeapAnalysis { lockfileVersion: number; lockfileName?: string; lockfilePackages: number; packageName: string | null }

export interface LeapCheckReport {
  schema: 1;
  kind: 'nexus-leap-check';
  service: { dirName: string; packageName: string | null };
  target: number;
  lockfile: { file: string; lockfileVersion: number; packages: number };
  npmrc: { present: boolean; location: 'project' | null; contentRead: false };
  catalog: LeapAnalysis['catalog'];
  depdb: LeapAnalysis['depdb'];
  dependencies: LeapEntry[];
  summary: LeapSummary;
  warnings: LeapWarning[];
  notes: LeapNote[];
  verdict: Verdict;
  complete: boolean;
}

// ---- helpers ---------------------------------------------------------------------------------------------------------------------------

/** Code-unit order (never locale dependent). */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const PREFIXES = /^(?:sk_|pk_|ghp_|gho_|AKIA|eyJ|xox[bp]-|glpat-|Bearer)/;

/**
 * SL-4 for a package name (SPEC 3.7 rule 4). Real npm names are long, hyphenated and lower-case (`babel-plugin-transform-es2015-modules-commonjs`),
 * so the length-and-digit and base64 rules of SL-4 are narrowed here: a name is secret-like when it contains a canary, a hex run of 32 or more,
 * a known token prefix, a mixed-case token (a letter of each case and a digit, 24 or more characters) or a separator-free lower-case token of 32 or
 * more characters with a letter and a digit.
 */
export function isSecretLikeName(name: string): boolean {
  if (containsCanary(name)) return true;
  for (const seg of name.split('/')) {
    if (/^[0-9a-fA-F]{32,}$/.test(seg) || PREFIXES.test(seg)) return true;
    if (seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg) && /[a-z]/.test(seg) && /[A-Z]/.test(seg) && /\d/.test(seg)) return true;
    if (seg.length >= 32 && /^[a-z0-9]+$/.test(seg) && /[a-z]/.test(seg) && /\d/.test(seg)) return true;
  }
  return false;
}

interface PackageJson { name: string | null; direct: Set<string>; dev: Set<string> }

function readPackageJson(dir: string): PackageJson {
  const file = path.join(dir, 'package.json');
  let doc: unknown;
  try { doc = JSON.parse(stripBom(readFileSync(file, 'utf8'))); } catch { throw new LeapError('PACKAGE_UNREADABLE', 'cannot read package.json (missing or not valid JSON)'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new LeapError('PACKAGE_UNREADABLE', 'cannot read package.json (it is not a JSON object)');
  const d = doc as Record<string, unknown>;
  const keys = (field: string): string[] => (d[field] && typeof d[field] === 'object' && !Array.isArray(d[field]) ? Object.keys(d[field] as object) : []);
  const prod = new Set([...keys('dependencies'), ...keys('optionalDependencies')]);
  const dev = new Set(keys('devDependencies').filter((n) => !prod.has(n)));
  return { name: typeof d.name === 'string' && d.name.length <= 214 ? d.name : null, direct: new Set([...prod, ...keys('devDependencies')]), dev };
}

/** Host classes in the order a group of copies reports them: the worst first, so a bad copy is never hidden by a good one. */
const HOST_PRIORITY: HostClass[] = ['other', 'public-npm', 'unknown', 'leap'];

const REASON_ORDER_BLOCKING = ['NOT_IN_LEAP', 'RESOLVED_NON_LEAP', 'DEPRECATED_IN_LEAP', 'COMPAT_BROKEN'] as const;
const REASON_ORDER_REVIEW = ['TARGET_NOT_IN_LEAP', 'COMPAT_UNKNOWN', 'NODE_ENGINE_CONFLICT', 'HOST_UNKNOWN', 'NAME_REDACTED'] as const;

function enginesExclude(range: string | null, target: number): boolean {
  if (range === null) return false;
  const valid = semver.validRange(range);
  if (valid === null) return false;
  return !semver.intersects(valid, `>=${target}.0.0 <${target + 1}.0.0-0`, { includePrerelease: true });
}

export function parseLeapHosts(values: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const v of values ?? []) {
    const host = normaliseLeapHost(v);
    if (host === null) throw new LeapError('USAGE', '--leap-host must be a host name or a registry URL (the value is not shown)');
    out.add(host);
  }
  return out;
}

// ---- analysis -----------------------------------------------------------------------------------------------------------------------------

interface Group { name: string; version: string | null; keys: string[]; topLevel: boolean; engines: Array<string | null> }

/** The analysis shared by `leap check` and `deps --leap`. Throws LeapError for an unusable input (exit 2 for the CLI). */
export function analyseLeap(dirArg: string, opts: LeapOptions): FullAnalysis {
  const dir = path.resolve(dirArg);
  const target = opts.target ?? TARGET_MAJOR;
  const maxAgeDays = opts.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const now = opts.now ?? new Date();
  const leapHosts = parseLeapHosts(opts.leapHosts);

  // the inputs named by flags are read first, so a bad flag input is reported before a project problem
  const catalog: Catalog = loadCatalog(opts.catalog);
  const depdb: Depdb | null = opts.depdb !== undefined ? loadDepdb(opts.depdb) : null;
  if (!existsSync(path.join(dir, 'package-lock.json'))) {
    throw new LeapError('LOCKFILE_MISSING', existsSync(path.join(dir, 'npm-shrinkwrap.json'))
      ? 'no package-lock.json (an npm-shrinkwrap.json exists, but NEXUS does not read it yet)'
      : 'no package-lock.json');
  }
  const pkg = readPackageJson(dir);
  let lock;
  try { lock = readLockfile(dir); } catch (e) { throw new LeapError('LOCKFILE_UNREADABLE', (e as Error).message); }
  const hosts = readResolvedHosts(dir, leapHosts);

  // one group per distinct name@version
  const groups = new Map<string, Group>();
  let installedCount = 0;
  for (const p of lock.packages as LockPackage[]) {
    if (!p.installed) continue;
    installedCount++;
    const gk = `${p.realName}@${p.version ?? ''}`;
    let g = groups.get(gk);
    if (!g) { g = { name: p.realName, version: p.version, keys: [], topLevel: false, engines: [] }; groups.set(gk, g); }
    g.keys.push(p.key);
    g.engines.push(p.enginesNode);
    if (p.key === `node_modules/${p.name}`) g.topLevel = true;
  }

  const fresh = freshness(catalog.exportedAtMs, now.getTime(), maxAgeDays);
  const entries: Array<{ sort: [string, string, string]; entry: LeapEntry }> = [];
  for (const g of groups.values()) {
    const classes = g.keys.map((k) => hosts.get(k) ?? 'unknown');
    const hostClass = HOST_PRIORITY.find((c) => classes.includes(c)) ?? 'unknown';
    const direct = g.topLevel && pkg.direct.has(g.name);
    const dev: boolean | null = direct ? pkg.dev.has(g.name) : null;
    const secret = isSecretLikeName(g.name);
    const validName = NPM_NAME_RE.test(g.name) && g.name.length <= 214;
    const display = secret ? '{redacted}' : /^[A-Za-z0-9@._~/-]{1,214}$/.test(g.name) ? g.name : '{invalid-name}';

    const base = { name: display, installed: g.version, direct, dev, hostClass };
    let entry: LeapEntry;
    if (secret) {
      entry = { ...base, inCatalog: 'no', installedInLeap: 'no', recommendedTarget: null, targetInLeap: 'unknown', deprecatedInstalled: 'unknown', verdict: 'review', reasons: ['NAME_REDACTED'], info: [] };
    } else {
      const cat = validName ? catalog.packages.get(g.name) : undefined;
      const installedInLeap: YesNo = cat !== undefined && g.version !== null && cat.versions.has(g.version) ? 'yes' : 'no';
      const lookup = depdb !== null && validName ? lookupDepdb(depdb, g.name, g.version) : { entryPresent: false, match: null };
      const match = lookup.match;
      const recommendedTarget = match?.recommendedTarget ?? null;
      const targetInLeap: YesNoUnknown = recommendedTarget === null ? 'unknown' : cat !== undefined && cat.versions.has(recommendedTarget) ? 'yes' : 'no';
      const deprecatedInstalled: YesNoUnknown = cat === undefined ? 'unknown' : cat.deprecatedAll || (g.version !== null && cat.deprecated.has(g.version)) ? 'yes' : 'no';

      const found = new Set<string>();
      if (g.version !== null && installedInLeap === 'no') found.add('NOT_IN_LEAP');
      if (hostClass === 'public-npm' || hostClass === 'other') found.add('RESOLVED_NON_LEAP');
      if (deprecatedInstalled === 'yes') found.add('DEPRECATED_IN_LEAP');
      if (match?.node24 === 'breaks' && !(recommendedTarget !== null && targetInLeap === 'yes')) found.add('COMPAT_BROKEN');
      if (recommendedTarget !== null && targetInLeap === 'no') found.add('TARGET_NOT_IN_LEAP');
      if (match?.node24 === 'unknown') found.add('COMPAT_UNKNOWN');
      if (lock.lockfileVersion !== 1 && recommendedTarget === null && g.engines.some((e) => enginesExclude(e, target))) found.add('NODE_ENGINE_CONFLICT');
      if (hostClass === 'unknown' && leapHosts.size > 0) found.add('HOST_UNKNOWN');

      const reasons = [...REASON_ORDER_BLOCKING, ...REASON_ORDER_REVIEW].filter((r) => found.has(r));
      const info: string[] = [];
      if ((match?.node24 === 'needs-upgrade' || match?.node24 === 'breaks') && targetInLeap === 'yes') info.push('UPGRADE_NEEDED_TARGET_AVAILABLE');
      if (depdb !== null && match === null) info.push('NO_RECOMMENDATION');
      if (cat === undefined) info.push('CATALOG_GAP_SUSPECTED');
      if (depdb !== null && depdb.format === 'dependency-compat' && lookup.entryPresent) info.push(`DEPDB_EVIDENCE_${(match?.evidence ?? depdb.entries.get(g.name)!.evidence).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`);
      info.sort(cmp);

      let verdict: DepVerdict;
      if (g.version === null || !validName) verdict = 'unknown';
      else if (reasons.some((r) => (REASON_ORDER_BLOCKING as readonly string[]).includes(r))) verdict = 'blocked';
      else if (reasons.length > 0) verdict = 'review';
      else verdict = 'ok';
      entry = { ...base, inCatalog: cat !== undefined ? 'yes' : 'no', installedInLeap, recommendedTarget, targetInLeap, deprecatedInstalled, verdict, reasons, info };
    }
    entries.push({ sort: [display, g.version ?? '', g.name], entry });
  }
  entries.sort((a, b) => cmp(a.sort[0], b.sort[0]) || cmp(a.sort[1], b.sort[1]) || cmp(a.sort[2], b.sort[2]));
  const dependencies = entries.map((e) => e.entry);

  const verdicts: Record<DepVerdict, number> = { ok: 0, review: 0, blocked: 0, unknown: 0 };
  for (const d of dependencies) verdicts[d.verdict]++;
  const directCount = dependencies.filter((d) => d.direct).length;
  const summary: LeapSummary = { checked: dependencies.length, direct: directCount, transitive: dependencies.length - directCount, verdicts };

  const warnings: LeapWarning[] = [];
  if (fresh.future) warnings.push({ code: 'CATALOG_FROM_FUTURE', detail: { exportedAt: catalog.exportedAt } });
  if (fresh.stale) warnings.push({ code: 'CATALOG_STALE', detail: { ageDays: fresh.ageDays, maxAgeDays } });
  if (leapHosts.size === 0) warnings.push({ code: 'LEAP_HOST_NOT_CONFIGURED' });
  warnings.sort((a, b) => cmp(a.code, b.code));

  const notes: LeapNote[] = [];
  if (lock.partial) notes.push({ code: 'LOCKFILE_V1_PARTIAL' }, { code: 'ENGINES_UNKNOWN' });
  if (depdb !== null && target !== TARGET_MAJOR) notes.push({ code: 'DEPDB_DESCRIBES_NODE_24' });

  const { verdict, complete } = decideVerdict({
    resolvedFindings: verdicts.review + verdicts.blocked,
    unproven: verdicts.unknown + (fresh.stale || fresh.future ? 1 : 0),
    skipped: 0,
    errored: 0,
  });

  return {
    catalog: { file: catalog.file, exportedAt: catalog.exportedAt, ageDays: fresh.ageDays, maxAgeDays, stale: fresh.stale, packageCount: catalog.packageCount },
    depdb: depdb !== null ? { file: depdb.file, entryCount: depdb.entryCount } : null,
    dependencies, summary, warnings, notes, verdict, complete,
    lockfileVersion: lock.lockfileVersion, lockfilePackages: installedCount, packageName: pkg.name,
  };
}

/** `.npmrc` presence: an lstat of `<dir>/.npmrc` only. The file is never opened and the user-level file is not examined (A-08). */
export function npmrcPresence(dirArg: string): { present: boolean; location: 'project' | null; contentRead: false } {
  let present = false;
  try { lstatSync(path.join(path.resolve(dirArg), '.npmrc')); present = true; } catch { present = false; }
  return { present, location: present ? 'project' : null, contentRead: false };
}

/** Full report of `nexus leap check`. */
export function leapCheck(dirArg: string, opts: LeapOptions): LeapCheckReport {
  const dir = path.resolve(dirArg);
  const a = analyseLeap(dir, opts);
  return {
    schema: 1, kind: 'nexus-leap-check',
    service: { dirName: path.basename(dir), packageName: a.packageName },
    target: opts.target ?? TARGET_MAJOR,
    lockfile: { file: 'package-lock.json', lockfileVersion: a.lockfileVersion, packages: a.lockfilePackages },
    npmrc: npmrcPresence(dir),
    catalog: a.catalog, depdb: a.depdb, dependencies: a.dependencies, summary: a.summary, warnings: a.warnings, notes: a.notes, verdict: a.verdict, complete: a.complete,
  };
}

/**
 * The helper behind `nexus deps --leap <catalog>` (SPEC 3.4): the same analysis as `leap check`, without the report envelope. The `deps` command puts the
 * result under a `leap` key of its report and changes nothing else. Throws LeapError, whose message is printed as `nexus: <message>` with exit 2.
 */
export function leapForDeps(dir: string, opts: LeapOptions): { catalog: LeapAnalysis['catalog']; depdb: LeapAnalysis['depdb']; dependencies: LeapEntry[]; summary: LeapSummary; warnings: LeapWarning[]; notes: LeapNote[]; verdict: Verdict; complete: boolean } {
  const a = analyseLeap(dir, opts);
  return { catalog: a.catalog, depdb: a.depdb, dependencies: a.dependencies, summary: a.summary, warnings: a.warnings, notes: a.notes, verdict: a.verdict, complete: a.complete };
}

// ---- options from flags and the environment --------------------------------------------------------------------------------------------------

export interface LeapFlags { catalog?: string; depdb?: string; leapHost?: string[]; target?: string; maxAgeDays?: string; now?: string }

/** Flags win over the environment (`NEXUS_LEAP_CATALOG`, `NEXUS_LEAP_HOSTS` comma-separated, `NEXUS_DEPDB`). Invalid numbers and dates throw LeapError USAGE. */
export function leapOptionsFromFlags(flags: LeapFlags, env: Readonly<Record<string, string | undefined>> = process.env): LeapOptions {
  const catalog = flags.catalog ?? (env.NEXUS_LEAP_CATALOG && env.NEXUS_LEAP_CATALOG.trim() !== '' ? env.NEXUS_LEAP_CATALOG : undefined);
  if (catalog === undefined) throw new LeapError('USAGE', 'no catalog given (use --catalog <leap-catalog.json> or set NEXUS_LEAP_CATALOG)');
  const depdb = flags.depdb ?? (env.NEXUS_DEPDB && env.NEXUS_DEPDB.trim() !== '' ? env.NEXUS_DEPDB : undefined);
  const envHosts = (env.NEXUS_LEAP_HOSTS ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  const leapHosts = flags.leapHost !== undefined && flags.leapHost.length > 0 ? flags.leapHost : envHosts;
  let target: number | undefined;
  if (flags.target !== undefined) {
    if (!/^\d{1,3}$/.test(flags.target.trim()) || Number(flags.target) < 1) throw new LeapError('USAGE', `--target must be a whole number such as ${TARGET_MAJOR}`);
    target = Number(flags.target.trim());
  }
  let maxAgeDays: number | undefined;
  if (flags.maxAgeDays !== undefined) {
    if (!/^\d{1,6}$/.test(flags.maxAgeDays.trim())) throw new LeapError('USAGE', '--max-age-days must be a non-negative whole number');
    maxAgeDays = Number(flags.maxAgeDays.trim());
  }
  let now: Date | undefined;
  if (flags.now !== undefined) {
    const t = parseIsoInstant(flags.now);
    if (t === null) throw new LeapError('USAGE', '--now must be an ISO-8601 instant such as 2026-11-28T00:00:00Z');
    now = new Date(t);
  }
  return { catalog, depdb, leapHosts, target, maxAgeDays, now };
}
