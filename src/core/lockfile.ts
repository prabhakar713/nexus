import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Read package-lock.json, read-only (T23). NEXUS never writes or regenerates a lockfile.
 * - lockfileVersion 2 and 3 carry a `packages` map: engines, install scripts, peer flags and the root's direct dependencies.
 * - lockfileVersion 1 carries only a `dependencies` tree (name, version, integrity, dev, optional, nested). It is read
 *   with `partial: true` and a `missing` list naming what that format does not hold. Nothing is inferred to fill the gap.
 * - Anything else is refused.
 */
export interface LockPackage {
  key: string;
  name: string;
  /** The package's real name: for an alias ("foo": "npm:bar@1") the target name, otherwise `name`. */
  realName: string;
  /** False for the root's workspace folders and for links: they are not an installed copy of a registry package. */
  installed: boolean;
  version: string | null;
  integrity: string | null;
  enginesNode: string | null;
  hasInstallScript: boolean;
  optional: boolean;
  peer: boolean;
}

export interface LockRead {
  file: string;
  lockfileVersion: 1 | 2 | 3;
  /** True for lockfileVersion 1: the format does not hold everything a 2 or 3 does. */
  partial: boolean;
  /** What the format does not hold, so a report can say "unknown" instead of "none". Empty for 2 and 3. */
  missing: string[];
  packages: LockPackage[];
  /** Names the root declares directly. Null for lockfileVersion 1, which does not record them. */
  direct: Set<string> | null;
}

export const V1_MISSING = ['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive'] as const;

interface V1Entry { version?: unknown; integrity?: unknown; optional?: unknown; dependencies?: Record<string, V1Entry> }
interface V23Pkg {
  name?: string; link?: boolean; version?: string; integrity?: string; engines?: { node?: string }; hasInstallScript?: boolean; optional?: boolean; peer?: boolean;
  dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string>;
}

const nameOfKey = (key: string): string => key.split('node_modules/').pop() ?? key;

function walkV1(tree: Record<string, V1Entry> | undefined, prefix: string, out: LockPackage[]): void {
  for (const [name, e] of Object.entries(tree ?? {})) {
    if (!e || typeof e !== 'object') continue;
    const key = `${prefix}node_modules/${name}`;
    out.push({
      key, name, realName: name, installed: true,
      version: typeof e.version === 'string' ? e.version : null,
      integrity: typeof e.integrity === 'string' ? e.integrity : null,
      enginesNode: null, hasInstallScript: false, optional: e.optional === true, peer: false,
    });
    walkV1(e.dependencies, key + '/', out);
  }
}

export function readLockfile(dir: string): LockRead {
  const file = path.join(path.resolve(dir), 'package-lock.json');
  if (!existsSync(file)) throw new Error('package-lock.json was not found. NEXUS does not regenerate a lockfile.');
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('package-lock.json is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('package-lock.json is not an object.');
  const lock = parsed as { lockfileVersion?: unknown; packages?: Record<string, V23Pkg>; dependencies?: Record<string, V1Entry> };
  const v = lock.lockfileVersion;
  if (v === 1) {
    const packages: LockPackage[] = [];
    walkV1(lock.dependencies, '', packages);
    return { file, lockfileVersion: 1, partial: true, missing: [...V1_MISSING], packages, direct: null };
  }
  if (v !== 2 && v !== 3) {
    throw new Error(`package-lock.json lockfileVersion ${v === undefined ? 'missing' : String(v)} is not supported. NEXUS reads lockfileVersion 1 (read-only, partial), 2 or 3 and never regenerates a lockfile.`);
  }
  const map = lock.packages ?? {};
  const root = map[''] ?? {};
  const direct = new Set<string>([...Object.keys(root.dependencies ?? {}), ...Object.keys(root.devDependencies ?? {}), ...Object.keys(root.optionalDependencies ?? {})]);
  const packages: LockPackage[] = [];
  for (const [key, p] of Object.entries(map)) {
    if (key === '') continue;
    packages.push({
      key, name: nameOfKey(key), realName: typeof p.name === 'string' && p.name.length > 0 ? p.name : nameOfKey(key),
      installed: key.includes('node_modules/') && p.link !== true, version: p.version ?? null, integrity: p.integrity ?? null, enginesNode: p.engines?.node ?? null,
      hasInstallScript: p.hasInstallScript === true, optional: p.optional === true, peer: p.peer === true,
    });
  }
  return { file, lockfileVersion: v, partial: false, missing: [], packages, direct };
}
