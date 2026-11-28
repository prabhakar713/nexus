import path from 'node:path';
import semver from 'semver';
import { LeapError, readJsonInput, type Issue } from './errors.js';
import { NPM_NAME_RE } from './catalog.js';

/**
 * Dependency database input for `--depdb` (SPEC 3.3). Two formats, auto-detected:
 *  1. `nexus-depdb` (schema 1): `entries[] { name, evidence, source, ranges[ { range, node24, recommendedTarget|recommended } ] }`.
 *  2. `dependency-compat.json` (schemaVersion 1.x, `records[]`), adapted by `adaptDependencyCompat`.
 * The first range (file order) that contains the installed version wins. `unknown` means unknown and is never treated as "works".
 */

export type Node24Status = 'works' | 'needs-upgrade' | 'breaks' | 'unknown';
export interface DepdbRange { range: string; node24: Node24Status; recommendedTarget: string | null }
export interface DepdbEntry { name: string; evidence: string; source: string; ranges: DepdbRange[] }

export interface Depdb {
  /** Base name of the file. */
  file: string;
  format: 'nexus-depdb' | 'dependency-compat';
  entryCount: number;
  entries: ReadonlyMap<string, DepdbEntry>;
}

export interface DepdbMatch { node24: Node24Status; recommendedTarget: string | null; evidence: string }
export interface DepdbLookup { entryPresent: boolean; match: DepdbMatch | null }

const STATUSES: readonly string[] = ['works', 'needs-upgrade', 'breaks', 'unknown'];
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const validVersion = (v: unknown): v is string => typeof v === 'string' && semver.valid(v) === v;

/** The first range of the package's entry that contains `installed`; `match` is null when there is no entry, no installed version or no range matches. */
export function lookupDepdb(db: Depdb, name: string, installed: string | null): DepdbLookup {
  const entry = db.entries.get(name);
  if (!entry) return { entryPresent: false, match: null };
  if (installed === null || semver.valid(installed) === null) return { entryPresent: true, match: null };
  for (const r of entry.ranges) {
    if (semver.satisfies(installed, r.range, { includePrerelease: true })) return { entryPresent: true, match: { node24: r.node24, recommendedTarget: r.recommendedTarget, evidence: entry.evidence } };
  }
  return { entryPresent: true, match: null };
}

// ---- format 1 -----------------------------------------------------------------------------------------------------------------------

function parseNexusDepdb(doc: Record<string, unknown>, issues: Issue[]): DepdbEntry[] {
  const add = (p: string, m: string): void => { if (issues.length < 200) issues.push({ path: p, message: m }); };
  if (doc.schema !== 1) add('schema', 'must be the number 1');
  if (!Array.isArray(doc.entries)) { add('entries', 'must be an array'); return []; }
  const out: DepdbEntry[] = [];
  const seen = new Set<string>();
  doc.entries.forEach((raw, i) => {
    const at = `entries[${i}]`;
    if (!isObject(raw)) { add(at, 'must be an object'); return; }
    const name = raw.name;
    if (typeof name !== 'string' || !NPM_NAME_RE.test(name) || name.length > 214) add(`${at}.name`, 'must be a lower-case npm package name');
    else if (seen.has(name)) add(`${at}.name`, 'duplicate package name');
    else seen.add(name);
    const evidence = typeof raw.evidence === 'string' && /^[A-Za-z0-9._-]{1,60}$/.test(raw.evidence) ? raw.evidence : 'unknown';
    const source = typeof raw.source === 'string' && /^[A-Za-z0-9._ -]{1,60}$/.test(raw.source) ? raw.source : 'unknown';
    const ranges: DepdbRange[] = [];
    if (!Array.isArray(raw.ranges)) add(`${at}.ranges`, 'must be an array');
    else raw.ranges.forEach((r, j) => {
      const rat = `${at}.ranges[${j}]`;
      if (!isObject(r)) { add(rat, 'must be an object'); return; }
      if (typeof r.range !== 'string' || semver.validRange(r.range) === null) add(`${rat}.range`, 'must be a valid semver range');
      if (typeof r.node24 !== 'string' || !STATUSES.includes(r.node24)) add(`${rat}.node24`, 'must be works, needs-upgrade, breaks or unknown');
      const target = r.recommendedTarget !== undefined ? r.recommendedTarget : r.recommended;
      if (target !== undefined && target !== null && !validVersion(target)) add(`${rat}.recommendedTarget`, 'must be a semver version or null');
      if (typeof r.range === 'string' && typeof r.node24 === 'string' && STATUSES.includes(r.node24) && semver.validRange(r.range) !== null && (target === undefined || target === null || validVersion(target))) {
        ranges.push({ range: r.range, node24: r.node24 as Node24Status, recommendedTarget: (target as string | null | undefined) ?? null });
      }
    });
    if (typeof name === 'string') out.push({ name, evidence, source, ranges });
  });
  return out;
}

// ---- format 2: dependency-compat.json -----------------------------------------------------------------------------------------------------

const RULE_STATUS: Record<string, Node24Status> = { supported: 'works', verify: 'unknown', upgrade: 'needs-upgrade', replace: 'breaks', blocker: 'breaks' };

/**
 * Adapt `dependency-compat.json` (schemaVersion 1.x, `records[]`) to format-1 entries. Two record shapes are understood:
 *  - the file in `data/` (T30): `nexusMatchRules[ { range, verdict } ]` are the version-aware ranges, in file order, mapped
 *    supported -> works, verify -> unknown, upgrade -> needs-upgrade, replace and blocker -> breaks; the target of a needs-upgrade or breaks
 *    range is `recommendedAction.minVersion` when present;
 *  - the shape SPEC 3.3 describes: `node24Support` ok -> works, partial -> needs-upgrade below `minVersionByNode.node24.version` (else unknown),
 *    not-supported and broken -> breaks, unknown and not-applicable -> unknown; the target is `minVersionByNode.node24.version`, except when its
 *    `basis` is `registry-engines-admits-only` (the database says that basis merely permits Node 24): then no target and status unknown.
 * `evidenceLevel` is carried as the entry's evidence. Records without a usable name are listed in `issues` and skipped.
 */
export function adaptDependencyCompat(doc: unknown): { entries: DepdbEntry[]; issues: Issue[] } {
  const issues: Issue[] = [];
  if (!isObject(doc) || typeof doc.schemaVersion !== 'string' || !/^1\.\d+\.\d+$/.test(doc.schemaVersion) || !Array.isArray(doc.records)) {
    return { entries: [], issues: [{ path: '$', message: 'not a dependency-compat database (schemaVersion 1.x.y and records[] are required)' }] };
  }
  const entries: DepdbEntry[] = [];
  const seen = new Set<string>();
  doc.records.forEach((raw, i) => {
    const at = `records[${i}]`;
    if (!isObject(raw) || typeof raw.name !== 'string' || !NPM_NAME_RE.test(raw.name)) { issues.push({ path: `${at}.name`, message: 'must be a lower-case npm package name' }); return; }
    if (seen.has(raw.name)) { issues.push({ path: `${at}.name`, message: 'duplicate record' }); return; }
    seen.add(raw.name);
    const evidence = typeof raw.evidenceLevel === 'string' && /^[A-Za-z0-9._-]{1,60}$/.test(raw.evidenceLevel) ? raw.evidenceLevel : 'unknown';
    entries.push({ name: raw.name, evidence, source: 'dependency-compat', ranges: rangesOfRecord(raw) });
  });
  return { entries, issues };
}

function rangesOfRecord(r: Record<string, unknown>): DepdbRange[] {
  if (Array.isArray(r.nexusMatchRules) && r.nexusMatchRules.length > 0) {
    const action = isObject(r.recommendedAction) ? r.recommendedAction : {};
    const minVersion = validVersion(action.minVersion) ? action.minVersion : null;
    const out: DepdbRange[] = [];
    for (const rule of r.nexusMatchRules) {
      if (!isObject(rule) || typeof rule.range !== 'string' || semver.validRange(rule.range) === null) continue;
      const node24 = typeof rule.verdict === 'string' ? (RULE_STATUS[rule.verdict] ?? 'unknown') : 'unknown';
      out.push({ range: rule.range, node24, recommendedTarget: node24 === 'needs-upgrade' || node24 === 'breaks' ? minVersion : null });
    }
    return out;
  }
  const min = isObject(r.minVersionByNode) && isObject(r.minVersionByNode.node24) ? r.minVersionByNode.node24 : null;
  const admitsOnly = min !== null && min.basis === 'registry-engines-admits-only';
  const version = min !== null && !admitsOnly && validVersion(min.version) ? min.version : null;
  if (admitsOnly) return [{ range: '*', node24: 'unknown', recommendedTarget: null }];
  switch (r.node24Support) {
    case 'ok': return [{ range: '*', node24: 'works', recommendedTarget: version }];
    case 'partial': return version !== null
      ? [{ range: `<${version}`, node24: 'needs-upgrade', recommendedTarget: version }, { range: '*', node24: 'unknown', recommendedTarget: null }]
      : [{ range: '*', node24: 'unknown', recommendedTarget: null }];
    case 'not-supported': case 'broken': return [{ range: '*', node24: 'breaks', recommendedTarget: version }];
    default: return [{ range: '*', node24: 'unknown', recommendedTarget: null }];
  }
}

// ---- loading ---------------------------------------------------------------------------------------------------------------------------

/** Read, detect, validate and index a dependency database file. Throws LeapError (exit 2). */
export function loadDepdb(file: string): Depdb {
  const doc = readJsonInput(file, 'depdb');
  const base = path.basename(file);
  const issues: Issue[] = [];
  let format: Depdb['format'];
  let list: DepdbEntry[];
  if (isObject(doc) && Array.isArray(doc.entries)) {
    format = 'nexus-depdb';
    list = parseNexusDepdb(doc, issues);
  } else if (isObject(doc) && Array.isArray(doc.records)) {
    format = 'dependency-compat';
    const adapted = adaptDependencyCompat(doc);
    list = adapted.entries;
    // a record that cannot be adapted is skipped (that package then has no database entry); only an unusable file is refused
    if (adapted.entries.length === 0) issues.push(...adapted.issues);
  } else {
    throw new LeapError('DEPDB_INVALID', `the dependency database ${base} has an unknown format (expected entries[] or records[])`, [{ path: '$', message: 'unknown format' }]);
  }
  if (issues.length > 0) throw new LeapError('DEPDB_INVALID', `invalid dependency database ${base}: ${issues.length} error${issues.length === 1 ? '' : 's'}`, issues);
  const entries = new Map<string, DepdbEntry>();
  for (const e of list) entries.set(e.name, e);
  return { file: base, format, entryCount: entries.size, entries };
}
