import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readConfigText } from './config-read.js';
import { parseYamlBounded } from './yaml-parse.js';

const MAX_LOCKFILE_BYTES = 64 * 1024 * 1024;

function readLockfileText(file: string): { status: 'ok'; text: string } | { status: 'missing' | 'symlink' | 'too-large' | 'error' } {
  try {
    const st = lstatSync(file);
    if (st.isSymbolicLink()) return { status: 'symlink' };
    if (!st.isFile()) return { status: 'error' };
    if (st.size > MAX_LOCKFILE_BYTES) return { status: 'too-large' };
    return { status: 'ok', text: readFileSync(file, 'utf8') };
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? String((e as { code?: unknown }).code) : '';
    if (code === 'ENOENT') return { status: 'missing' };
    return { status: 'error' };
  }
}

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
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
}

export interface LockRead {
  file: string;
  lockfileName?: string;
  packageManager?: 'npm' | 'yarn' | 'pnpm';
  lockfileVersion: number;
  /** True for lockfileVersion 1 or yarn.lock: the format does not hold everything package-lock v2/v3 or pnpm-lock holds. */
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

/** Deeper than this is refused. A 30 000-deep tree must not become a stack overflow. */
const MAX_LOCK_DEPTH = 32;

function walkV1(tree: Record<string, V1Entry> | undefined, prefix: string, out: LockPackage[], depth = 1): void {
  if (depth > MAX_LOCK_DEPTH) throw new Error('package-lock.json is nested too deeply.');
  for (const [name, e] of Object.entries(tree ?? {})) {
    if (!e || typeof e !== 'object') continue;
    const key = `${prefix}node_modules/${name}`;
    out.push({
      key, name, realName: name, installed: true,
      version: typeof e.version === 'string' ? e.version : null,
      integrity: typeof e.integrity === 'string' ? e.integrity : null,
      enginesNode: null, hasInstallScript: false, optional: e.optional === true, peer: false,
    });
    walkV1(e.dependencies, key + '/', out, depth + 1);
  }
}

function directFromPackageJson(dir: string): Set<string> | null {
  const r = readConfigText(path.join(path.resolve(dir), 'package.json'));
  if (r.status !== 'ok') return null;
  try {
    const pkg = JSON.parse(r.text) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown>; optionalDependencies?: Record<string, unknown> } | null;
    if (!pkg || typeof pkg !== 'object') return null;
    return new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
    ]);
  } catch {
    return null;
  }
}

function packageNameFromSpec(spec: string): string {
  const trimmed = spec.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('@')) {
    const slash = trimmed.indexOf('/');
    const atAfterScope = slash >= 0 ? trimmed.indexOf('@', slash + 1) : -1;
    return atAfterScope >= 0 ? trimmed.slice(0, atAfterScope) : trimmed;
  }
  const at = trimmed.indexOf('@');
  return at >= 0 ? trimmed.slice(0, at) : trimmed;
}

function parseYarnLock(dir: string, file: string, text: string): LockRead {
  const direct = directFromPackageJson(dir);
  const packages: LockPackage[] = [];
  const seen = new Set<string>();
  const isBerry = /(?:^|\n)__metadata:\s*(?:\n|$)/.test(text);

  if (isBerry) {
    const doc = parseYamlBounded(text) as Record<string, unknown> | null;
    if (!doc || typeof doc !== 'object') throw new Error('yarn.lock is not valid YAML.');
    for (const [specList, rawEntry] of Object.entries(doc)) {
      if (specList === '__metadata' || !rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as { version?: unknown; checksum?: unknown; dependencies?: Record<string, unknown>; peerDependencies?: Record<string, unknown> };
      const firstSpec = specList.split(',')[0] ?? specList;
      const name = packageNameFromSpec(firstSpec);
      const version = typeof entry.version === 'string' || typeof entry.version === 'number' ? String(entry.version) : null;
      if (!name) continue;
      const key = `${name}@${version ?? 'unknown'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const deps: Record<string, string> = {};
      for (const [d, v] of Object.entries(entry.dependencies ?? {})) deps[d] = String(v);
      const peers: Record<string, string> = {};
      for (const [d, v] of Object.entries(entry.peerDependencies ?? {})) peers[d] = String(v);
      packages.push({
        key,
        name,
        realName: name,
        installed: true,
        version,
        integrity: typeof entry.checksum === 'string' ? entry.checksum : null,
        enginesNode: null,
        hasInstallScript: false,
        optional: false,
        peer: Object.keys(peers).length > 0,
        ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}),
        ...(Object.keys(peers).length > 0 ? { peerDependencies: peers } : {}),
      });
    }
    return {
      file,
      lockfileName: 'yarn.lock',
      packageManager: 'yarn',
      lockfileVersion: 2,
      partial: true,
      missing: direct ? ['engines', 'hasInstallScript', 'peer'] : ['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive'],
      packages,
      direct,
    };
  }

  // Yarn v1 parser (block indented format)
  let currentSpecs: string[] = [];
  let version: string | null = null;
  let integrity: string | null = null;
  let optional = false;
  let inDepsBlock = false;
  let currentDeps: Record<string, string> = {};

  const flush = (): void => {
    if (currentSpecs.length === 0) return;
    const name = packageNameFromSpec(currentSpecs[0] ?? '');
    if (name) {
      const key = `${name}@${version ?? 'unknown'}`;
      if (!seen.has(key)) {
        seen.add(key);
        packages.push({
          key,
          name,
          realName: name,
          installed: true,
          version,
          integrity,
          enginesNode: null,
          hasInstallScript: false,
          optional,
          peer: false,
          ...(Object.keys(currentDeps).length > 0 ? { dependencies: currentDeps } : {}),
        });
      }
    }
    currentSpecs = [];
    version = null;
    integrity = null;
    optional = false;
    inDepsBlock = false;
    currentDeps = {};
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      if (!trimmed) flush();
      continue;
    }
    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t') && rawLine.endsWith(':')) {
      flush();
      currentSpecs = rawLine.slice(0, -1).split(',').map((s) => s.trim());
      continue;
    }
    if (currentSpecs.length === 0) continue;
    if (/^(?:dependencies|optionalDependencies):$/.test(trimmed)) {
      inDepsBlock = true;
      continue;
    }
    if (inDepsBlock) {
      if (/^\s{4,}|\t\t/.test(rawLine)) {
        const dm = /^["']?([^"'\s]+)["']?\s+["']?([^"']+)["']?$/.exec(trimmed);
        if (dm) currentDeps[dm[1]!] = dm[2]!.trim();
        continue;
      }
      inDepsBlock = false;
    }
    const vm = /^version\s+["']?([^"'\s]+)["']?/.exec(trimmed);
    if (vm) { version = vm[1]!; continue; }
    const im = /^integrity\s+["']?(\S+?)["']?$/.exec(trimmed);
    if (im) { integrity = im[1]!; continue; }
    if (/^optional\s+true\b/.test(trimmed)) optional = true;
  }
  flush();

  return {
    file,
    lockfileName: 'yarn.lock',
    packageManager: 'yarn',
    lockfileVersion: 1,
    partial: true,
    missing: direct ? ['engines', 'hasInstallScript', 'peer'] : ['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive'],
    packages,
    direct,
  };
}

function parsePnpmPkgKey(rawKey: string): { name: string; version: string | null } {
  const withoutPeers = rawKey.replace(/\([^)]*\).*$/, '');
  const trimmed = withoutPeers.startsWith('/') ? withoutPeers.slice(1) : withoutPeers;
  if (trimmed.startsWith('@')) {
    const slash = trimmed.indexOf('/');
    const rest = slash >= 0 ? trimmed.slice(slash + 1) : '';
    const sepIdx = rest.indexOf('@') >= 0 ? rest.indexOf('@') : rest.indexOf('/');
    if (slash >= 0 && sepIdx >= 0) {
      const name = `${trimmed.slice(0, slash + 1)}${rest.slice(0, sepIdx)}`;
      const version = rest.slice(sepIdx + 1).replace(/_.*/, '') || null;
      return { name, version };
    }
    return { name: trimmed, version: null };
  }
  const sepIdx = trimmed.indexOf('@') >= 0 ? trimmed.indexOf('@') : trimmed.indexOf('/');
  if (sepIdx >= 0) {
    return { name: trimmed.slice(0, sepIdx), version: trimmed.slice(sepIdx + 1).replace(/_.*/, '') || null };
  }
  return { name: trimmed, version: null };
}

function parsePnpmLock(dir: string, file: string, text: string): LockRead {
  const doc = parseYamlBounded(text) as {
    lockfileVersion?: unknown;
    dependencies?: Record<string, unknown>;
    devDependencies?: Record<string, unknown>;
    optionalDependencies?: Record<string, unknown>;
    importers?: Record<string, { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown>; optionalDependencies?: Record<string, unknown> }>;
    packages?: Record<string, { engines?: { node?: unknown }; requiresBuild?: unknown; hasBin?: unknown; optional?: unknown; dependencies?: Record<string, unknown>; peerDependencies?: Record<string, unknown>; resolution?: { integrity?: unknown } }>;
    snapshots?: Record<string, { dependencies?: Record<string, unknown>; optionalDependencies?: Record<string, unknown>; peerDependencies?: Record<string, unknown> }>;
  } | null;
  if (!doc || typeof doc !== 'object') throw new Error('pnpm-lock.yaml is not valid YAML.');
  const rawVer = Number.parseFloat(String(doc.lockfileVersion ?? '0'));
  const lockfileVersion = Number.isFinite(rawVer) && rawVer > 0 ? Math.trunc(rawVer) : 9;

  const rootImporter = doc.importers?.['.'];
  let direct: Set<string> | null = null;
  if (rootImporter) {
    direct = new Set([
      ...Object.keys(rootImporter.dependencies ?? {}),
      ...Object.keys(rootImporter.devDependencies ?? {}),
      ...Object.keys(rootImporter.optionalDependencies ?? {}),
    ]);
  } else if (doc.dependencies || doc.devDependencies || doc.optionalDependencies) {
    direct = new Set([
      ...Object.keys(doc.dependencies ?? {}),
      ...Object.keys(doc.devDependencies ?? {}),
      ...Object.keys(doc.optionalDependencies ?? {}),
    ]);
  } else {
    direct = directFromPackageJson(dir);
  }

  const snapshots = doc.snapshots ?? {};
  const packages: LockPackage[] = [];
  for (const [rawKey, entry] of Object.entries(doc.packages ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, version } = parsePnpmPkgKey(rawKey);
    if (!name) continue;
    const snap = snapshots[rawKey];
    const pnpmDeps: Record<string, string> = {};
    for (const [d, v] of Object.entries(entry.dependencies ?? {})) pnpmDeps[d] = String(v);
    for (const [d, v] of Object.entries(snap?.dependencies ?? {})) pnpmDeps[d] = String(v);
    const pnpmPeers: Record<string, string> = {};
    for (const [d, v] of Object.entries(entry.peerDependencies ?? {})) pnpmPeers[d] = String(v);
    for (const [d, v] of Object.entries(snap?.peerDependencies ?? {})) pnpmPeers[d] = String(v);
    packages.push({
      key: rawKey,
      name,
      realName: name,
      installed: true,
      version,
      integrity: typeof entry.resolution?.integrity === 'string' ? entry.resolution.integrity : null,
      enginesNode: typeof entry.engines?.node === 'string' ? entry.engines.node : null,
      hasInstallScript: entry.requiresBuild === true || entry.hasBin === true,
      optional: entry.optional === true,
      peer: Object.keys(pnpmPeers).length > 0,
      ...(Object.keys(pnpmDeps).length > 0 ? { dependencies: pnpmDeps } : {}),
      ...(Object.keys(pnpmPeers).length > 0 ? { peerDependencies: pnpmPeers } : {}),
    });
  }

  return {
    file,
    lockfileName: 'pnpm-lock.yaml',
    packageManager: 'pnpm',
    lockfileVersion,
    partial: false,
    missing: [],
    packages,
    direct,
  };
}

export function readLockfile(dir: string): LockRead {
  const rootDir = path.resolve(dir);
  const candidates: Array<{ name: 'pnpm-lock.yaml' | 'yarn.lock' | 'package-lock.json'; pm: 'pnpm' | 'yarn' | 'npm' }> = [
    { name: 'pnpm-lock.yaml', pm: 'pnpm' },
    { name: 'yarn.lock', pm: 'yarn' },
    { name: 'package-lock.json', pm: 'npm' },
  ];

  for (const c of candidates) {
    const file = path.join(rootDir, c.name);
    const read = readLockfileText(file);
    if (read.status === 'missing') continue;
    if (read.status === 'symlink') throw new Error(`${c.name} is a symbolic link. NEXUS does not follow links and does not regenerate a lockfile.`);
    if (c.pm === 'pnpm') {
      if (read.status !== 'ok') throw new Error('pnpm-lock.yaml is not valid YAML.');
      return parsePnpmLock(rootDir, file, read.text);
    }
    if (c.pm === 'yarn') {
      if (read.status !== 'ok') throw new Error('yarn.lock could not be read.');
      return parseYarnLock(rootDir, file, read.text);
    }
    if (read.status !== 'ok') throw new Error('package-lock.json is not valid JSON.');
    let parsed: unknown;
    try { parsed = JSON.parse(read.text); } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/maximum call stack/i.test(msg)) throw new Error('package-lock.json is nested too deeply.');
      throw new Error('package-lock.json is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('package-lock.json is not an object.');
    const lock = parsed as { lockfileVersion?: unknown; packages?: Record<string, V23Pkg>; dependencies?: Record<string, V1Entry> };
    const v = lock.lockfileVersion;
    if (v === 1) {
      const packages: LockPackage[] = [];
      walkV1(lock.dependencies, '', packages);
      return { file, lockfileName: 'package-lock.json', packageManager: 'npm', lockfileVersion: 1, partial: true, missing: [...V1_MISSING], packages, direct: null };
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
        ...(p.dependencies ? { dependencies: p.dependencies } : {}),
      });
    }
    return { file, lockfileName: 'package-lock.json', packageManager: 'npm', lockfileVersion: v, partial: false, missing: [], packages, direct };
  }

  throw new Error('package-lock.json was not found. NEXUS does not regenerate a lockfile.');
}
