import path from 'node:path';
import semver from 'semver';
import { NATIVE_HINTS } from '../scanner/index.js';
import { readLockfile } from '../core/lockfile.js';
import type { FileStatus } from '../core/files.js';
import { buildCompatSection, loadCompat, type CompatSection } from '../core/dependency-compat.js';
import { TARGET_MAJOR } from '../core/target.js';

export interface DepsReport {
  dir: string;
  target: number;
  lockfileVersion: number;
  /** Null for lockfileVersion 1, which does not record the root's direct dependencies. */
  directCount: number | null;
  /** Null for lockfileVersion 1 (see directCount). Use packageCount there. */
  transitiveCount: number | null;
  /** Distinct package names in the lockfile. */
  packageCount: number;
  enginesNote: string;
  incompatibleEngines: Array<{ name: string; version: string | null; enginesNode: string }>;
  installScripts: string[];
  nativeHints: string[];
  optional: string[];
  peer: string[];
  /** True for lockfileVersion 1: only what that format holds is reported. Empty lists for `missing` fields mean unknown, not none. */
  partial: boolean;
  /** What the lockfile format does not hold (engines, hasInstallScript, peer, direct-vs-transitive for v1). Empty for 2 and 3. */
  missing: string[];
  files: FileStatus[];
  /** Dependency compatibility database verdicts (T30). `evaluated: false` when the target is not the Node major the database describes. */
  compat: CompatSection;
}

export interface DepsOptions {
  /** Override the built-in database with this file (validated against the schema; refused when invalid). */
  compatFile?: string;
  /** The date used for the staleness rules. Default: the clock. */
  today?: Date;
}

/** The Node major the database describes. */
export const COMPAT_TARGET = TARGET_MAJOR;

const NOTE = 'engines metadata is declared, not proven: a package can work on the target with an old engines field, or fail with a new one.';

export function analyseLockfile(dir: string, target: number, opts: DepsOptions = {}): DepsReport {
  const lock = readLockfile(dir);
  // Load first: a bad --compat-file is refused before anything is reported.
  const loaded = opts.compatFile !== undefined || target === COMPAT_TARGET ? loadCompat(opts.compatFile) : null;
  const installed = new Set<string>();
  const incompatible: DepsReport['incompatibleEngines'] = [];
  const installScripts: string[] = [];
  const nativeHints: string[] = [];
  const optional: string[] = [];
  const peer: string[] = [];
  const targetVersion = `${target}.0.0`;
  for (const pkg of lock.packages) {
    installed.add(pkg.name);
    if (pkg.hasInstallScript) installScripts.push(pkg.name);
    if (NATIVE_HINTS.includes(pkg.name)) nativeHints.push(pkg.name);
    if (pkg.optional) optional.push(pkg.name);
    if (pkg.peer) peer.push(pkg.name);
    const range = pkg.enginesNode;
    if (!range) continue;
    let ok = false;
    try { ok = semver.satisfies(targetVersion, range); } catch { ok = false; }
    if (!ok) incompatible.push({ name: pkg.name, version: pkg.version, enginesNode: range });
  }
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  return {
    dir: path.resolve(dir),
    target,
    lockfileVersion: lock.lockfileVersion,
    directCount: lock.direct ? lock.direct.size : null,
    transitiveCount: lock.direct ? [...installed].filter((n) => !lock.direct!.has(n)).length : null,
    packageCount: installed.size,
    enginesNote: NOTE,
    incompatibleEngines: incompatible.sort((a, b) => a.name.localeCompare(b.name)),
    installScripts: uniq(installScripts),
    nativeHints: uniq(nativeHints),
    optional: uniq(optional),
    peer: uniq(peer),
    partial: lock.partial,
    missing: lock.missing,
    files: [{ file: lock.lockfileName ?? 'package-lock.json', status: 'ok' }],
    compat: loaded && target === COMPAT_TARGET
      ? buildCompatSection(lock.packages.map((p) => ({ key: p.key, name: p.realName, version: p.version, enginesNode: p.enginesNode, hasInstallScript: p.hasInstallScript, optional: p.optional, installed: p.installed })), lock.direct, loaded, opts.today ?? new Date(), NATIVE_HINTS)
      : { evaluated: false, reason: `the dependency database describes Node ${COMPAT_TARGET} only; the target is ${target}` },
  };
}
