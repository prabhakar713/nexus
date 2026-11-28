import path from 'node:path';
import semver from 'semver';
import { weightedJaccard, WEIGHTS } from '../fleet/similarity.js';
import type { FsPort } from '../fleet/ports.js';
import { PACKAGE_RE, type ProfileFacts } from './schema.js';

/**
 * The profile extractor (T45, SPEC 5.6 step 5 and 5.7). It reads `package.json`, the lockfile and the existence of `tsconfig.json`: NAMES, VERSIONS and
 * yes/no facts only, never a source file. The same function builds the stored profile (`learn --service-dir`) and the profile `similar`/`suggest` compare against,
 * so both sides produce the same tokens.
 */

export const FRAMEWORKS: Readonly<Record<string, string>> = {
  express: 'Express', fastify: 'Fastify', koa: 'Koa', '@hapi/hapi': 'Hapi', '@nestjs/core': 'NestJS',
};
export const MAX_DEPENDENCIES = 200;
const DEP_VERSION_RE = /^[0-9A-Za-z.^~<>=| *+-]{1,64}$/;
const LOCKFILES: ReadonlyArray<{ file: string; manager: string }> = [
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'npm-shrinkwrap.json', manager: 'npm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
];

export interface ExtractedProfile {
  /** Everything of ProfileFacts except `fromMajor` (decided by the caller) and `inventoryCounts` (null here: the caller fills it from the inventory port). */
  facts: Omit<ProfileFacts, 'fromMajor'>;
  /** The Node major of `engines.node` when it names one lower bound; otherwise null. */
  enginesMajor: number | null;
  /** Locked versions of direct dependencies (npm lockfiles only). */
  locked: ReadonlyMap<string, string>;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function readJson(fs: FsPort, file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file).toString('utf8').replace(/^\uFEFF/, '')); } catch { return undefined; }
}

function enginesMajorOf(range: unknown): number | null {
  if (typeof range !== 'string') return null;
  try {
    const r = new semver.Range(range);
    if (r.set.length !== 1) return null;
    const min = semver.minVersion(r);
    if (min === null || min.major < 4 || min.major > 23) return null;
    return min.major;
  } catch { return null; }
}

function lockfileInfo(fs: FsPort, dir: string, direct: readonly string[]): { manager: string | null; version: number | null; locked: Map<string, string> } {
  const locked = new Map<string, string>();
  for (const l of LOCKFILES) {
    const file = path.join(dir, l.file);
    if (!fs.existsSync(file)) continue;
    if (l.manager === 'npm') {
      const j = readJson(fs, file);
      const lv = isObj(j) && Number.isInteger(j.lockfileVersion) ? (j.lockfileVersion as number) : null;
      if (isObj(j)) {
        const pk = isObj(j.packages) ? j.packages : null;
        const tree = isObj(j.dependencies) ? j.dependencies : null;
        for (const name of direct) {
          const e = pk !== null ? pk[`node_modules/${name}`] : tree !== null ? tree[name] : undefined;
          if (isObj(e) && typeof e.version === 'string' && semver.valid(e.version) !== null) locked.set(name, e.version);
        }
      }
      return { manager: 'npm', version: lv, locked };
    }
    let text = '';
    try { text = fs.readFileSync(file).toString('utf8').slice(0, 4096); } catch { /* unreadable: version unknown */ }
    if (l.manager === 'yarn') {
      const m = /__metadata:\s*\n\s+version:\s*(\d+)/.exec(text);
      return { manager: 'yarn', version: m !== null ? Number(m[1]) : 1, locked };
    }
    const m = /^lockfileVersion:\s*['"]?(\d+)/m.exec(text);
    return { manager: 'pnpm', version: m !== null ? Number(m[1]) : null, locked };
  }
  return { manager: null, version: null, locked };
}

/** Null when `dir` has no readable package.json (NOT_A_NODE_PROJECT for `similar`/`suggest`, PROFILE_SKIPPED for `learn`). */
export function extractProfile(dir: string, fs: FsPort): ExtractedProfile | null {
  const pkg = readJson(fs, path.join(dir, 'package.json'));
  if (!isObj(pkg)) return null;
  const declared: Record<string, string> = {};
  for (const section of ['dependencies', 'optionalDependencies'] as const) {
    const s = pkg[section];
    if (!isObj(s)) continue;
    for (const [name, v] of Object.entries(s)) if (typeof v === 'string' && PACKAGE_RE.test(name) && DEP_VERSION_RE.test(v) && declared[name] === undefined) declared[name] = v;
  }
  const names = Object.keys(declared).sort().slice(0, MAX_DEPENDENCIES);
  const dependencies: Record<string, string> = {};
  for (const n of names) dependencies[n] = declared[n]!;
  const devDeps = isObj(pkg.devDependencies) ? pkg.devDependencies : {};
  const frameworks = [...new Set(names.filter((n) => FRAMEWORKS[n] !== undefined).map((n) => FRAMEWORKS[n]!))].sort();
  const lock = lockfileInfo(fs, dir, names);
  return {
    facts: {
      frameworks,
      packageManager: lock.manager,
      lockfileVersion: lock.version,
      moduleType: pkg.type === 'module' ? 'module' : 'commonjs',
      hasTypescript: fs.existsSync(path.join(dir, 'tsconfig.json')) || declared.typescript !== undefined || devDeps.typescript !== undefined,
      inventoryCounts: null,
      dependencies,
    },
    enginesMajor: enginesMajorOf(isObj(pkg.engines) ? pkg.engines.node : undefined),
    locked: lock.locked,
  };
}

/** The concrete version a dependency resolves to: the locked one, else the lowest version its declared range allows (null when not a semver range). */
export function resolvedVersion(profile: ExtractedProfile, name: string): string | null {
  const locked = profile.locked.get(name);
  if (locked !== undefined) return locked;
  const declared = profile.facts.dependencies[name];
  if (declared === undefined) return null;
  try { return semver.minVersion(declared)?.version ?? null; } catch { return null; }
}

/** Tokens of a profile (SPEC 5.7): node:<major> 3, fw:<name> 2, pm:<name> 1, dep:<name> 1 each. */
export function profileTokens(fromMajor: number, f: Pick<ProfileFacts, 'frameworks' | 'packageManager' | 'dependencies'>): Map<string, number> {
  const out = new Map<string, number>();
  out.set(`node:${fromMajor}`, WEIGHTS.node);
  for (const fw of f.frameworks) out.set(`fw:${fw}`, WEIGHTS.fw);
  if (f.packageManager !== null) out.set(`pm:${f.packageManager}`, WEIGHTS.pm);
  for (const d of Object.keys(f.dependencies).sort()) out.set(`dep:${d}`, WEIGHTS.dep);
  return out;
}

export { weightedJaccard };
