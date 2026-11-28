import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { registerLeap } from '../src/cli/register-leap.js';
import { runCli, type CliRun } from './cli-harness.js';
import { fixturePath, makeServiceCopy, tempDir } from './phase3-helpers.js';

/** Shared helpers of the F3 tests (T43). Fixtures are never written: every test works on a temp copy. */

export const CATALOG = fixturePath('leap', 'leap-catalog.json');
export const DEPDB = fixturePath('leap', 'dependency-db.sample.json');
export const NOW = '2026-11-28T00:00:00Z';
export const HOST = 'leap.example.invalid';

export const leapCli = (args: string[]): Promise<CliRun> => runCli(registerLeap, args);
export const nodeService = (opts: { dirName?: string } = {}): string => makeServiceCopy('node14-lockfile-v1', opts);
export const jsonOf = (r: CliRun): any => JSON.parse(r.stdout);
export const readJson = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
export function writeJson(file: string, value: unknown): string { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); return file; }

/** The command of leap/EXPECTED.md on `dir`, plus extra flags. */
export const fullArgs = (dir: string, extra: string[] = []): string[] => ['leap', 'check', dir, '--catalog', CATALOG, '--depdb', DEPDB, '--leap-host', HOST, '--now', NOW, ...extra];
export const check = (dir: string, extra: string[] = []): Promise<CliRun> => leapCli(fullArgs(dir, extra));

/** A catalog file in a new temp folder: the fixture catalog changed by `edit` (or a whole replacement document). */
export function catalogFile(edit: (doc: any) => any | void = () => undefined, name = 'leap-catalog.json'): string {
  const doc = readJson(CATALOG);
  const out = edit(doc) ?? doc;
  return writeJson(path.join(tempDir('nx-leap-'), name), out);
}

export interface GenPkg { name: string; version?: string | null; resolved?: string | null; engines?: string; dev?: boolean; nestedIn?: string }
export interface GenOptions {
  lockfileVersion?: 1 | 2 | 3;
  name?: string;
  deps?: Record<string, string>;
  devDeps?: Record<string, string>;
  packages: GenPkg[];
  dirName?: string;
  noLock?: boolean;
  shrinkwrap?: boolean;
}

const defaultResolved = (p: GenPkg): string => `https://${HOST}/repository/npm/${p.name}/-/${p.name.split('/').pop()}-${p.version}.tgz`;

/** A service directory with a generated package.json and package-lock.json (version 1, 2 or 3). */
export function generatedService(o: GenOptions): string {
  const dir = tempDir('nx-leap-svc-', o.dirName ?? 'svc');
  writeJson(path.join(dir, 'package.json'), { name: o.name ?? 'generated-service', version: '1.0.0', private: true, dependencies: o.deps ?? {}, devDependencies: o.devDeps ?? {} });
  if (o.noLock) return dir;
  const v = o.lockfileVersion ?? 1;
  const lockName = o.shrinkwrap ? 'npm-shrinkwrap.json' : 'package-lock.json';
  if (v === 1) {
    const tree: Record<string, any> = {};
    const entry = (p: GenPkg): any => {
      const e: any = {};
      if (p.version !== null) e.version = p.version ?? '1.0.0';
      const resolved = p.resolved === undefined ? defaultResolved({ ...p, version: p.version ?? '1.0.0' }) : p.resolved;
      if (resolved !== null) e.resolved = resolved;
      if (p.dev) e.dev = true;
      return e;
    };
    for (const p of o.packages.filter((x) => x.nestedIn === undefined)) tree[p.name] = entry(p);
    for (const p of o.packages.filter((x) => x.nestedIn !== undefined)) { (tree[p.nestedIn!].dependencies ??= {})[p.name] = entry(p); }
    writeJson(path.join(dir, lockName), { name: o.name ?? 'generated-service', version: '1.0.0', lockfileVersion: 1, requires: true, dependencies: tree });
  } else {
    const packages: Record<string, any> = { '': { name: o.name ?? 'generated-service', version: '1.0.0', dependencies: o.deps ?? {}, devDependencies: o.devDeps ?? {} } };
    for (const p of o.packages) {
      const key = p.nestedIn ? `node_modules/${p.nestedIn}/node_modules/${p.name}` : `node_modules/${p.name}`;
      const e: any = { version: p.version ?? '1.0.0' };
      const resolved = p.resolved === undefined ? defaultResolved({ ...p, version: p.version ?? '1.0.0' }) : p.resolved;
      if (resolved !== null) e.resolved = resolved;
      if (p.engines) e.engines = { node: p.engines };
      if (p.dev) e.dev = true;
      packages[key] = e;
    }
    writeJson(path.join(dir, lockName), { name: o.name ?? 'generated-service', version: '1.0.0', lockfileVersion: v, requires: true, packages });
  }
  return dir;
}

/** The expected rows of leap/EXPECTED.md for the node14 fixture with `--depdb` and `--leap-host`. */
export const EXPECTED_ROWS = [
  { name: 'accepts', installed: '1.3.8', direct: false, dev: null, hostClass: 'leap', inCatalog: 'yes', installedInLeap: 'yes', recommendedTarget: null, targetInLeap: 'unknown', deprecatedInstalled: 'no', verdict: 'ok', reasons: [], info: ['NO_RECOMMENDATION'] },
  { name: 'express', installed: '4.17.1', direct: true, dev: false, hostClass: 'leap', inCatalog: 'yes', installedInLeap: 'yes', recommendedTarget: '4.21.2', targetInLeap: 'yes', deprecatedInstalled: 'no', verdict: 'ok', reasons: [], info: ['UPGRADE_NEEDED_TARGET_AVAILABLE'] },
  { name: 'left-pad', installed: '1.3.0', direct: true, dev: false, hostClass: 'public-npm', inCatalog: 'yes', installedInLeap: 'yes', recommendedTarget: '1.3.0', targetInLeap: 'yes', deprecatedInstalled: 'yes', verdict: 'blocked', reasons: ['RESOLVED_NON_LEAP', 'DEPRECATED_IN_LEAP'], info: [] },
  { name: 'legacy-internal-lib', installed: '0.4.2', direct: true, dev: false, hostClass: 'leap', inCatalog: 'no', installedInLeap: 'no', recommendedTarget: null, targetInLeap: 'unknown', deprecatedInstalled: 'unknown', verdict: 'blocked', reasons: ['NOT_IN_LEAP'], info: ['CATALOG_GAP_SUSPECTED', 'NO_RECOMMENDATION'] },
  { name: 'mocha', installed: '9.2.2', direct: true, dev: true, hostClass: 'leap', inCatalog: 'yes', installedInLeap: 'yes', recommendedTarget: '10.8.2', targetInLeap: 'no', deprecatedInstalled: 'no', verdict: 'review', reasons: ['TARGET_NOT_IN_LEAP'], info: [] },
] as const;
