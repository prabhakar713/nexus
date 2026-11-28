import path from 'node:path';
import semver from 'semver';
import { containsCanary } from '../core/egress.js';
import { parseIsoInstant } from './age.js';
import { LeapError, readJsonInput, type Issue } from './errors.js';

/**
 * `leap-catalog.json` (ASSUMPTION A-03, SPEC 3.2): the file the LEAP administrators export. Validation reports `[{ path, message }]` and never echoes
 * the file's content: messages say what is wrong, not what the value was; an unknown key is named only when the name is a short harmless identifier.
 * `notes` is read and never output. Allowed keys: top level `schema`, `registry`, `exportedAt`, `exportedBy`, `packages`, `notes`, `synthetic`
 * (the SPEC example and the fixture carry `registry` and `synthetic`); package level `name`, `versions`, `deprecated`, `nodeEngines`, `notes`.
 */

export const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const NAME_MAX = 214;
const MAX_ISSUES = 200;
const TOP_KEYS = ['schema', 'registry', 'exportedAt', 'exportedBy', 'packages', 'notes', 'synthetic'] as const;
const PACKAGE_KEYS = ['name', 'versions', 'deprecated', 'nodeEngines', 'notes'] as const;
const LABEL = /^[A-Za-z0-9 ._:/()+@-]{1,80}$/;

export interface CatalogPackage { versions: ReadonlySet<string>; deprecatedAll: boolean; deprecated: ReadonlySet<string> }

export interface Catalog {
  /** Base name of the file (never the directory). */
  file: string;
  /** As written in the file. */
  exportedAt: string;
  exportedAtMs: number;
  packageCount: number;
  packages: ReadonlyMap<string, CatalogPackage>;
}

/** A key name safe to print: short identifier text that is not itself a secret-looking value. */
export function safeName(key: string): string {
  if (/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) && !containsCanary(key) && !/^(?:sk_|pk_|ghp_|gho_|AKIA|eyJ|xox[bp]-|glpat-|Bearer)/.test(key)) return key;
  return '<name withheld>';
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Validate a parsed catalog. Returns the issues (empty when valid). Never throws, never echoes values. */
export function validateCatalog(doc: unknown): Issue[] {
  const issues: Issue[] = [];
  const add = (p: string, message: string): void => { if (issues.length < MAX_ISSUES) issues.push({ path: p, message }); else if (issues.length === MAX_ISSUES) issues.push({ path: '$', message: 'more errors are not shown' }); };
  if (!isObject(doc)) return [{ path: '$', message: 'the catalog must be a JSON object' }];

  for (const key of Object.keys(doc)) if (!(TOP_KEYS as readonly string[]).includes(key)) add('$', `unknown top-level key "${safeName(key)}" (not allowed; its value is not shown)`);
  if (doc.schema !== 1) add('schema', 'must be the number 1');
  if (doc.exportedAt === undefined) add('exportedAt', 'is required (an ISO-8601 instant such as 2026-09-01T00:00:00Z)');
  else if (parseIsoInstant(doc.exportedAt) === null) add('exportedAt', 'must be an ISO-8601 instant with Z or an offset');
  if (doc.registry !== undefined && !(typeof doc.registry === 'string' && LABEL.test(doc.registry))) add('registry', 'must be a short label');
  if (doc.exportedBy !== undefined && !(typeof doc.exportedBy === 'string' && /^[A-Za-z0-9._@-]{1,64}$/.test(doc.exportedBy))) add('exportedBy', 'must be a name of 1 to 64 letters, digits, . _ @ -');
  if (doc.notes !== undefined && typeof doc.notes !== 'string') add('notes', 'must be text');
  if (doc.synthetic !== undefined && typeof doc.synthetic !== 'boolean') add('synthetic', 'must be true or false');

  if (!Array.isArray(doc.packages)) { add('packages', 'must be an array'); return issues; }
  const seen = new Set<string>();
  doc.packages.forEach((raw, i) => {
    const at = `packages[${i}]`;
    if (!isObject(raw)) { add(at, 'must be an object'); return; }
    for (const key of Object.keys(raw)) if (!(PACKAGE_KEYS as readonly string[]).includes(key)) add(at, `unknown key "${safeName(key)}" (not allowed; its value is not shown)`);
    const name = raw.name;
    if (typeof name !== 'string' || name.length === 0 || name.length > NAME_MAX || !NPM_NAME_RE.test(name)) add(`${at}.name`, 'must be a lower-case npm package name, optionally @scope/name');
    else if (seen.has(name)) add(`${at}.name`, 'duplicate package name');
    else seen.add(name);
    if (raw.notes !== undefined && typeof raw.notes !== 'string') add(`${at}.notes`, 'must be text');

    const listed = new Set<string>();
    if (!Array.isArray(raw.versions)) add(`${at}.versions`, 'must be an array of version strings');
    else raw.versions.forEach((v, j) => {
      if (typeof v !== 'string' || semver.valid(v) !== v) add(`${at}.versions[${j}]`, 'must be a valid semver version such as 1.2.3');
      else if (listed.has(v)) add(`${at}.versions[${j}]`, 'duplicate version');
      else listed.add(v);
    });

    if (raw.deprecated !== undefined) {
      if (!Array.isArray(raw.deprecated)) add(`${at}.deprecated`, 'must be an array');
      else raw.deprecated.forEach((v, j) => {
        if (typeof v !== 'string' || (v !== '*' && !listed.has(v))) add(`${at}.deprecated[${j}]`, 'must be "*" or one of the listed versions');
      });
    }
    if (raw.nodeEngines !== undefined) {
      if (!isObject(raw.nodeEngines)) add(`${at}.nodeEngines`, 'must be an object of version to semver range');
      else for (const [version, range] of Object.entries(raw.nodeEngines)) {
        const where = `${at}.nodeEngines[${JSON.stringify(containsCanary(version) || version.length > 40 ? '<key withheld>' : version)}]`;
        if (!listed.has(version)) add(where, 'the key must be one of the listed versions');
        if (typeof range !== 'string' || semver.validRange(range) === null) add(where, 'the value must be a valid semver range');
      }
    }
  });
  return issues;
}

/** Build the lookup structure from a catalog that passed `validateCatalog`. */
export function buildCatalog(doc: unknown, file: string): Catalog {
  const d = doc as { exportedAt: string; packages: Array<{ name: string; versions: string[]; deprecated?: string[] }> };
  const packages = new Map<string, CatalogPackage>();
  for (const p of d.packages) {
    const deprecated = p.deprecated ?? [];
    packages.set(p.name, { versions: new Set(p.versions), deprecatedAll: deprecated.includes('*'), deprecated: new Set(deprecated.filter((v) => v !== '*')) });
  }
  return { file: path.basename(file), exportedAt: d.exportedAt, exportedAtMs: parseIsoInstant(d.exportedAt)!, packageCount: packages.size, packages };
}

/** Read, validate and index a catalog file. Throws LeapError (exit 2 for the CLI). */
export function loadCatalog(file: string): Catalog {
  const doc = readJsonInput(file, 'catalog');
  const issues = validateCatalog(doc);
  if (issues.length > 0) throw new LeapError('CATALOG_INVALID', `invalid catalog ${path.basename(file)}: ${issues.length} error${issues.length === 1 ? '' : 's'}`, issues);
  return buildCatalog(doc, file);
}

/** Validate a file for `leap validate-catalog`: the issue list (empty when valid) and the package count. Unreadable or non-JSON files throw. */
export function validateCatalogFile(file: string): { issues: Issue[]; packages: number } {
  const doc = readJsonInput(file, 'catalog');
  const issues = validateCatalog(doc);
  return { issues, packages: issues.length === 0 ? (doc as { packages: unknown[] }).packages.length : 0 };
}

/** An example catalog for `leap template`: static (no clock), valid, with the date and names clearly to be replaced. */
export function catalogTemplate(): Record<string, unknown> {
  return {
    schema: 1,
    registry: 'LEAP',
    exportedAt: '2026-09-01T00:00:00Z',
    exportedBy: 'leap.admin',
    notes: 'EXAMPLE ONLY. The LEAP administrators export the real file; replace every value. NEXUS never prints notes.',
    packages: [
      { name: 'express', versions: ['4.17.1', '4.18.2', '4.21.2'], deprecated: [], nodeEngines: { '4.17.1': '>= 0.10.0', '4.21.2': '>= 0.10.0' }, notes: 'optional free text, never printed' },
      { name: 'left-pad', versions: ['1.3.0'], deprecated: ['*'] },
      { name: '@example/internal-lib', versions: ['2.0.1'], deprecated: [] },
    ],
  };
}
