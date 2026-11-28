import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { z } from 'zod';
import { sha256Hex } from './canonical.js';
import { DEPENDENCY_COMPAT_SHA256 } from './data-pin.js';

/**
 * Dependency compatibility database (T30). The data comes from the research database (see docs/DEPENDENCY-COMPAT.md).
 * Principle: UNKNOWN STAYS UNKNOWN. `supported` is only ever produced by a rule whose evidence is a statement by the package author or vendor
 * (README, changelog, release notes, CI naming Node 24, vendor docs) or an engines.node range that names Node 24. A package that is not in the
 * database is `unknown-package` (confidence UNPROVEN), never "fine". Registry `engines` can add findings but never remove one, with one
 * documented exception: a vendor statement beats a registry engines range that excludes Node 24 (both are shown).
 */

export const VERDICTS = ['blocker', 'replace', 'upgrade', 'verify', 'unknown-package', 'supported'] as const;
export type Verdict = (typeof VERDICTS)[number];
/** Most to least severe. */
export const VERDICT_SEVERITY: Record<Verdict, number> = { blocker: 5, replace: 4, upgrade: 3, verify: 2, 'unknown-package': 2, supported: 0 };

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date such as 2026-11-28');
const HTTPS = z.string().regex(/^https:\/\//, 'an https URL');
const EvidenceItem = z.object({ claim: z.string().min(1), url: z.string().min(1) });
const RuleRange = z.string().min(1).refine((r) => semver.validRange(r) !== null, 'a valid semver range');

const RecordSchema = z.object({
  name: z.string().min(1),
  category: z.string().min(1),
  repository: z.string().nullable(),
  latest: z.object({
    version: z.string().refine((v) => semver.valid(v) !== null, 'a semver version'),
    publishedOn: DATE.nullable(),
    enginesNode: z.string().nullable(),
    npmDeprecated: z.string().nullable(),
    registryUrl: HTTPS,
  }),
  native: z.object({ value: z.enum(['yes', 'no', 'optional']), note: z.string().nullable() }),
  installScripts: z.object({ hasInstallScript: z.boolean(), scripts: z.array(z.string()), prebuildMechanism: z.string() }),
  node24Support: z.enum(['ok', 'partial', 'not-supported', 'broken', 'not-applicable', 'unknown']),
  node24Basis: z.enum(['vendor-doc', 'readme', 'changelog', 'release-note', 'ci-matrix', 'registry-engines-names-node', 'registry-engines-exclude', 'empirical']).nullable(),
  node24Scope: z.string().nullable(),
  node24Evidence: z.array(EvidenceItem),
  registryEnginesAdmitNode24: z.boolean().nullable(),
  deprecation: z.object({ status: z.enum(['deprecated', 'eol', 'unmaintained', 'superseded', 'active-or-unknown']), detail: z.string(), url: z.string().nullable(), replacement: z.string().nullable() }),
  knownIssues: z.array(z.looseObject({})),
  oldMajorNotes: z.array(z.looseObject({})),
  typicalOnNode14or16: z.string().nullable(),
  recommendedAction: z.object({ type: z.enum(['upgrade', 'replace', 'keep', 'vendor-confirm', 'remove']), text: z.string().min(1), minVersion: z.string().nullish(), replacement: z.string().nullish() }),
  risk: z.object({ level: z.enum(['high', 'medium', 'low']), why: z.string() }),
  bankImpact: z.enum(['critical', 'high', 'medium', 'low']),
  evidenceLevel: z.enum(['verified-empirical', 'verified-from-vendor', 'verified-from-registry-metadata', 'second-hand', 'unknown']),
  empiricalSmokeTests: z.array(z.looseObject({})),
  nexusMatchRules: z.array(z.object({ range: RuleRange, verdict: z.enum(['supported', 'verify', 'upgrade', 'replace', 'blocker']), reason: z.string().min(1) })).min(1),
  checkedOn: DATE,
}).superRefine((r, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (r.node24Support !== 'unknown' && r.node24Support !== 'not-applicable' && r.node24Evidence.length === 0) bad('node24Support other than unknown needs node24Evidence');
  if (r.node24Support === 'broken' && r.evidenceLevel !== 'verified-empirical') bad('broken needs evidenceLevel verified-empirical');
  if (r.evidenceLevel === 'verified-empirical' && r.node24Support !== 'broken') bad('verified-empirical is only used for broken');
  for (const e of r.node24Evidence) {
    // A file: URL is allowed only for an empirical result recorded in the research folder; every other evidence item is an https URL.
    if (!/^https:\/\//.test(e.url) && !(r.evidenceLevel === 'verified-empirical' && /^file:/.test(e.url))) bad(`evidence url must be https: ${e.url.slice(0, 40)}`);
  }
  if (r.nexusMatchRules.some((x) => x.verdict === 'supported')) {
    const vendor = r.evidenceLevel === 'verified-from-vendor';
    const names24 = r.node24Basis === 'registry-engines-names-node';
    if (!(vendor || names24) || r.node24Evidence.length === 0) bad('a supported rule needs vendor evidence or an engines range that names Node 24, with at least one evidence item');
  }
});

export const CompatDbSchema = z.object({
  schemaVersion: z.string().regex(/^1\.\d+\.\d+$/, 'schema version 1.x.y (this NEXUS reads major 1 only)'),
  title: z.string().optional(),
  checkedOn: DATE,
  statusDisclaimer: z.string().min(1),
  projection: z.string().optional(),
  nodeFacts: z.looseObject({ lifecycle: z.record(z.string(), z.looseObject({})).optional(), facts: z.array(z.looseObject({})).optional() }),
  generalSources: z.array(z.looseObject({ title: z.string(), url: HTTPS })),
  records: z.array(RecordSchema).min(1),
  topRiskForBank: z.array(z.looseObject({})).optional(),
  oldMajorsCannotRunOnNode24: z.array(z.looseObject({})).optional(),
  empiricalTests: z.array(z.looseObject({})).optional(),
}).superRefine((db, ctx) => {
  const seen = new Set<string>();
  for (const r of db.records) {
    if (seen.has(r.name)) ctx.addIssue({ code: 'custom', message: `duplicate record: ${r.name}` });
    seen.add(r.name);
  }
});

export type CompatRecord = z.infer<typeof RecordSchema>;
export type CompatDb = z.infer<typeof CompatDbSchema>;
export interface LoadedCompat { db: CompatDb; index: Map<string, CompatRecord>; source: 'built-in' | string }

export const DEFAULT_COMPAT_FILE = new URL('../../data/dependency-compat.json', import.meta.url);

/**
 * The built-in database must match the hash compiled into the program (SEC-005). A sidecar rewritten to match a tamper
 * still fails, because the expected hash is this constant. `root`, when set, is a portable bundle directory.
 * The error text does not include file bytes.
 */
export function verifyBuiltinData(root?: string): void {
  const file = root ? path.join(path.resolve(root), 'data', 'dependency-compat.json') : fileURLToPath(DEFAULT_COMPAT_FILE);
  const side = path.join(path.dirname(file), 'dependency-compat.sha256');
  if (!existsSync(file)) throw new Error('built-in dependency database is missing');
  if (!existsSync(side)) throw new Error('built-in dependency database hash file is missing');
  const hash = sha256Hex(readFileSync(file));
  const sideHash = readFileSync(side, 'utf8').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sideHash) || hash !== DEPENDENCY_COMPAT_SHA256 || sideHash !== DEPENDENCY_COMPAT_SHA256) {
    throw new Error('built-in dependency database hash does not match the program pin');
  }
}

/** Load and validate the database. Refuses (throws) on any schema problem: it never guesses. The message names JSON paths, never file content. A custom file is an operator override and is not pinned. */
export function loadCompat(file?: string): LoadedCompat {
  if (!file) verifyBuiltinData();
  const where = file ? path.resolve(file) : 'built-in';
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file ? path.resolve(file) : DEFAULT_COMPAT_FILE, 'utf8')); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(code === 'ENOENT' ? `compat file not found: ${where}` : `compat file is not readable valid JSON: ${where}`);
  }
  const parsed = CompatDbSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`compat file failed validation (${where}): ${issues.join('; ')}${parsed.error.issues.length > 8 ? `; and ${parsed.error.issues.length - 8} more` : ''}`);
  }
  return { db: parsed.data, index: new Map(parsed.data.records.map((r) => [r.name, r])), source: file ? where : 'built-in' };
}

// ---- data lint (audit HC-02, HC-04) ------------------------------------------------------------------------------------------

export interface RuleLintProblem { name: string; ruleIndex: number; code: 'dead-rule' | 'supported-from-zero'; detail: string }

/** Versions worth probing for one record: every bound named by its rules, one step each side of it, and the latest release. */
function probeVersions(r: Pick<CompatRecord, 'nexusMatchRules' | 'latest'>): string[] {
  const out = new Set<string>(['0.0.1', r.latest.version]);
  for (const rule of r.nexusMatchRules) {
    for (const set of new semver.Range(rule.range).set) {
      for (const cmp of set) {
        const v = cmp.semver as semver.SemVer | undefined;
        if (!v || !v.version) continue;
        out.add(v.version);
        for (const t of ['patch', 'minor', 'major'] as const) { const n = semver.inc(v.version, t); if (n) out.add(n); }
        out.add(`${v.major}.${v.minor}.${Math.max(0, v.patch - 1)}`);
        out.add(`${v.major}.${Math.max(0, v.minor - 1)}.999`);
        out.add(`${Math.max(0, v.major - 1)}.999.999`);
      }
    }
  }
  return [...out].filter((v) => semver.valid(v) !== null);
}

/**
 * A rule list is read first match wins. This finds the two shapes that gave false assurance: a rule that no probe version can reach because an
 * earlier rule already matches everything it matches (dead-rule), and a first rule that says "supported" for every version from 0.0.0.
 * Pure function over the data; run by the test suite on the built-in database. It never reads the network.
 */
export function lintCompatRules(db: Pick<CompatDb, 'records'>): RuleLintProblem[] {
  const problems: RuleLintProblem[] = [];
  for (const r of db.records) {
    const probes = probeVersions(r);
    const ranges = r.nexusMatchRules.map((x) => new semver.Range(x.range));
    r.nexusMatchRules.forEach((rule, i) => {
      const reachable = probes.some((v) => ranges[i]!.test(v) && !ranges.slice(0, i).some((e) => e.test(v)));
      if (!reachable) problems.push({ name: r.name, ruleIndex: i, code: 'dead-rule', detail: `range ${rule.range} (${rule.verdict}) matches no version that an earlier rule does not already match` });
    });
    const first = r.nexusMatchRules[0]!;
    if (first.verdict === 'supported' && semver.satisfies('0.0.1', first.range)) problems.push({ name: r.name, ruleIndex: 0, code: 'supported-from-zero', detail: `the first rule (${first.range}) says supported for version 0.0.1` });
  }
  return problems;
}

// ---- staleness ---------------------------------------------------------------------------------------------------------------

export type StalenessLevel = 'fresh' | 'warn' | 'degrade' | 'fail' | 'not-evaluated';
export const STALE_WARN_DAYS = 30;
export const STALE_DEGRADE_DAYS = 90;
export const STALE_FAIL_DAYS = 180;
export interface Staleness { ageDays: number | null; level: StalenessLevel; note: string }

/** Age of the data in days against `today`. A clock earlier than the data's date is not evaluated, never guessed. */
export function staleness(checkedOn: string, today: Date): Staleness {
  const t = Date.parse(checkedOn + 'T00:00:00Z');
  if (Number.isNaN(t) || Number.isNaN(today.getTime())) return { ageDays: null, level: 'not-evaluated', note: 'the date of the data or of today could not be read' };
  const age = Math.floor((today.getTime() - t) / 864e5);
  if (age < 0) return { ageDays: null, level: 'not-evaluated', note: `today is before the date of the data (${checkedOn}): the clock may be wrong` };
  const level: StalenessLevel = age > STALE_FAIL_DAYS ? 'fail' : age > STALE_DEGRADE_DAYS ? 'degrade' : age > STALE_WARN_DAYS ? 'warn' : 'fresh';
  const note = level === 'fresh' ? `data checked ${checkedOn}, ${age} day(s) ago`
    : level === 'warn' ? `dependency database is ${age} days old (checked ${checkedOn}); newer package releases may be missing`
    : level === 'degrade' ? `dependency database is ${age} days old (checked ${checkedOn}); every supported verdict is lowered to verify`
    : `dependency database is ${age} days old (checked ${checkedOn}); do not use this report for a go/no-go decision`;
  return { ageDays: age, level, note };
}

// ---- evaluation --------------------------------------------------------------------------------------------------------------

export interface InstalledPkg { name: string; version: string | null; path: string; dev?: boolean; hasInstallScript: boolean; enginesNode: string | null }
export type FindingConfidence = 'SAFE' | 'REVIEW' | 'UNPROVEN';
export interface CompatFinding {
  package: string;
  version: string | null;
  path: string;
  verdict: Verdict;
  /** SAFE: backed by cited evidence for this verdict. REVIEW: verify. UNPROVEN: the package is not in the database. */
  confidence: FindingConfidence;
  reason: string;
  source: 'database' | 'generic';
  rule: string | null;
  node24Support: CompatRecord['node24Support'] | null;
  scope: string | null;
  evidenceLevel: CompatRecord['evidenceLevel'] | 'none';
  evidence: string | null;
  databaseCheckedOn: string | null;
  action: string | null;
  /** Present when the lockfile engines range and the database disagree. */
  contradiction?: string;
}

/** Platform sub-packages are attributed to the parent that is in the database. Narrow on purpose: only prefixes the research named. */
const PLATFORM_PARENTS: Array<[RegExp, string]> = [
  [/^@esbuild\//, 'esbuild'], [/^@img\/sharp-/, 'sharp'], [/^@rollup\/rollup-/, 'rollup'], [/^@napi-rs\/snappy-/, 'snappy'],
];
export function platformParent(name: string): string | null {
  for (const [re, parent] of PLATFORM_PARENTS) if (re.test(name)) return parent;
  return null;
}

/** True when a range is valid and admits no Node 24 release. */
export function enginesExcludeNode24(range: string | null): boolean {
  if (!range) return false;
  try {
    return semver.validRange(range) !== null && !semver.satisfies('24.0.0', range) && !semver.satisfies('24.99.0', range);
  } catch { return false; }
}

const confidenceOf = (verdict: Verdict): FindingConfidence => (verdict === 'unknown-package' ? 'UNPROVEN' : verdict === 'verify' ? 'REVIEW' : 'SAFE');

export function evaluateInstance(loaded: LoadedCompat, pkg: InstalledPkg, st: Staleness, nativeHints: readonly string[]): CompatFinding {
  const rec = loaded.index.get(pkg.name);
  const base = { package: pkg.name, version: pkg.version, path: pkg.path };
  if (!rec) {
    // Generic signals only, never `supported`. Registry engines can add a finding here.
    if (enginesExcludeNode24(pkg.enginesNode)) {
      return { ...base, verdict: 'upgrade', confidence: 'REVIEW', reason: `engines.node "${pkg.enginesNode}" in the lockfile excludes Node 24; the package is not in the database`, source: 'generic', rule: null, node24Support: null, scope: null, evidenceLevel: 'none', evidence: null, databaseCheckedOn: null, action: null };
    }
    if (nativeHints.includes(pkg.name)) {
      return { ...base, verdict: 'verify', confidence: 'REVIEW', reason: 'native addon hint (NATIVE_HINTS): a prebuilt binary or a compiler toolchain for Node 24 (ABI 137) must exist; the package is not in the database', source: 'generic', rule: null, node24Support: null, scope: null, evidenceLevel: 'none', evidence: null, databaseCheckedOn: null, action: null };
    }
    const reason = 'package not in the database: Node 24 support unknown (not evaluated)' + (pkg.hasInstallScript ? '; has install scripts (possible native addon or binary download; needs an allowScripts entry under npm 12)' : '');
    return { ...base, verdict: 'unknown-package', confidence: 'UNPROVEN', reason, source: 'generic', rule: null, node24Support: null, scope: null, evidenceLevel: 'none', evidence: null, databaseCheckedOn: null, action: null };
  }
  const evidence = rec.node24Evidence[0]?.url ?? rec.latest.registryUrl;
  const dbFields = { source: 'database' as const, node24Support: rec.node24Support, scope: rec.node24Scope, evidenceLevel: rec.evidenceLevel, evidence, databaseCheckedOn: rec.checkedOn, action: rec.recommendedAction.text };
  const v = pkg.version !== null && semver.valid(pkg.version) ? pkg.version : null;
  if (v === null) {
    return { ...base, ...dbFields, verdict: 'verify', confidence: 'REVIEW', reason: `non-semver version (git, file or tarball): the database ranges cannot be matched`, rule: null };
  }
  let hit = rec.nexusMatchRules.find((rule) => semver.satisfies(v, rule.range, { includePrerelease: true }));
  let verdict: Verdict;
  let reason: string;
  let ruleRange: string | null;
  if (!hit) {
    verdict = 'verify'; reason = 'no database rule covers this version: unknown, test it or ask the vendor'; ruleRange = null;
  } else {
    verdict = hit.verdict; reason = hit.reason; ruleRange = hit.range;
  }
  if (verdict === 'supported' && semver.prerelease(rec.latest.version) === null && semver.gt(v, rec.latest.version)) {
    verdict = 'verify'; reason = `installed ${v} is newer than the newest version the database checked (${rec.latest.version}); ${reason}`;
  }
  if (verdict === 'supported' && (st.level === 'degrade' || st.level === 'fail')) {
    verdict = 'verify'; reason = `database is ${st.ageDays} days old; ${reason}`;
  }
  let contradiction: string | undefined;
  if (enginesExcludeNode24(pkg.enginesNode)) {
    if (verdict === 'supported') {
      contradiction = `the lockfile engines.node "${pkg.enginesNode}" excludes Node 24, but the vendor evidence says supported: the vendor statement wins and both are shown; confirm on a real install`;
    } else if (verdict === 'verify') {
      verdict = 'upgrade'; reason = `engines.node "${pkg.enginesNode}" in the lockfile excludes Node 24; ${reason}`;
    }
  }
  return { ...base, ...dbFields, verdict, confidence: confidenceOf(verdict), reason, rule: ruleRange, ...(contradiction ? { contradiction } : {}) };
}

// ---- whole-lockfile section --------------------------------------------------------------------------------------------------

export interface CompatSection {
  evaluated: boolean;
  /** Why nothing was evaluated, when `evaluated` is false. */
  reason?: string;
  database?: { file: string; schemaVersion: string; checkedOn: string; records: number; ageDays: number | null; staleness: StalenessLevel; stale: boolean; note: string };
  coverage?: { lockedPackages: number; covered: number; attributedToParent: number; notEvaluated: number; percentCovered: number; directPackages: number | null; directCovered: number | null; line: string };
  counts?: Record<Verdict, number>;
  findings?: CompatFinding[];
  /** name@version of instances with a supported verdict and no contradiction. */
  supported?: string[];
  /** Locked packages the database does not know that carry an install script or a native hint: material for the next database build. */
  databaseMisses?: Array<{ name: string; version: string | null; path: string; installScript: boolean; nativeHint: boolean }>;
  notes?: string[];
}

export interface LockEntry { key: string; name: string; version: string | null; enginesNode: string | null; hasInstallScript: boolean; optional: boolean; installed: boolean; dev?: boolean }

export function buildCompatSection(entries: LockEntry[], direct: Set<string> | null, loaded: LoadedCompat, today: Date, nativeHints: readonly string[]): CompatSection {
  const st = staleness(loaded.db.checkedOn, today);
  const installed = entries.filter((e) => e.installed);
  const names = new Set<string>();
  const covered = new Set<string>();
  const attributed = new Set<string>();
  const findings: CompatFinding[] = [];
  const supported: string[] = [];
  const misses = new Map<string, { name: string; version: string | null; path: string; installScript: boolean; nativeHint: boolean }>();
  const counts: Record<Verdict, number> = { blocker: 0, replace: 0, upgrade: 0, verify: 0, 'unknown-package': 0, supported: 0 };

  for (const e of installed) {
    const parent = platformParent(e.name);
    if (parent && !loaded.index.has(e.name)) { attributed.add(e.name); continue; }
    names.add(e.name);
    const f = evaluateInstance(loaded, { name: e.name, version: e.version, path: e.key, hasInstallScript: e.hasInstallScript, enginesNode: e.enginesNode, dev: e.dev }, st, nativeHints);
    counts[f.verdict]++;
    if (f.source === 'database') covered.add(e.name);
    const signal = f.source === 'generic' && (f.verdict !== 'unknown-package' || e.hasInstallScript);
    if (f.verdict === 'supported') {
      if (f.contradiction) findings.push(f); else supported.push(`${f.package}@${f.version}`);
    } else if (f.source === 'database' || signal) {
      findings.push(f);
    }
    if (f.source === 'generic' && (e.hasInstallScript || nativeHints.includes(e.name)) && !misses.has(e.name)) {
      misses.set(e.name, { name: e.name, version: e.version, path: e.key, installScript: e.hasInstallScript, nativeHint: nativeHints.includes(e.name) });
    }
  }
  findings.sort((a, b) => VERDICT_SEVERITY[b.verdict] - VERDICT_SEVERITY[a.verdict] || a.package.localeCompare(b.package) || a.path.localeCompare(b.path));
  const total = names.size;
  const pct = total === 0 ? 0 : Math.round((covered.size / total) * 1000) / 10;
  const directCovered = direct ? [...direct].filter((n) => loaded.index.has(n)).length : null;
  const line = `database covers ${covered.size} of ${total} locked packages (${pct}%); ${total - covered.size} not evaluated${direct ? `; ${directCovered} of ${direct.size} direct dependencies covered` : ''}`;
  const notes = [loaded.db.statusDisclaimer, st.note];
  if (attributed.size > 0) notes.push(`${attributed.size} platform sub-package(s) were attributed to their parent package and are not counted as unknown`);
  if (counts['unknown-package'] > 0) notes.push('unknown-package means not evaluated, not "no problems found"');
  return {
    evaluated: true,
    database: { file: loaded.source, schemaVersion: loaded.db.schemaVersion, checkedOn: loaded.db.checkedOn, records: loaded.db.records.length, ageDays: st.ageDays, staleness: st.level, stale: st.level !== 'fresh', note: st.note },
    coverage: { lockedPackages: total, covered: covered.size, attributedToParent: attributed.size, notEvaluated: total - covered.size, percentCovered: pct, directPackages: direct ? direct.size : null, directCovered, line },
    counts, findings, supported: [...new Set(supported)].sort(),
    databaseMisses: [...misses.values()].sort((a, b) => a.name.localeCompare(b.name)),
    notes,
  };
}
