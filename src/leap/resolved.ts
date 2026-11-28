import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LeapError, stripBom } from './errors.js';

/**
 * The `resolved` host-class reader (SPEC 3.5). `LockPackage` does not carry `resolved` and `src/core/lockfile.ts` is not edited by F3, so this file
 * parses package-lock.json once more. It returns a host CLASS per lockfile key and nothing else: the URL, its credentials and its host name never leave
 * `classifyResolved`. Keys use the same format as `readLockfile` (`node_modules/a/node_modules/b`), also for lockfileVersion 1.
 */

export type HostClass = 'leap' | 'public-npm' | 'other' | 'unknown';

/** Hosts always recognised as the public npm registry. */
export const PUBLIC_NPM_HOSTS: ReadonlySet<string> = new Set(['registry.npmjs.org', 'registry.yarnpkg.com']);

const NON_REGISTRY = /^(?:git\+|git:|git@|file:|link:|github:|gitlab:|bitbucket:|gist:|ssh:)/i;

/** A `--leap-host` value (a host name or a registry URL) as a lower-case host name; null when it is neither. The value is never echoed by callers. */
export function normaliseLeapHost(value: string): string | null {
  const v = value.trim();
  if (v === '' || /\s/.test(v)) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch { return null; }
}

/** The class of one `resolved` value. Without any configured LEAP host a non-public host is `unknown` (A-09: NEXUS never guesses which host is LEAP). */
export function classifyResolved(resolved: unknown, leapHosts: ReadonlySet<string>): HostClass {
  if (typeof resolved !== 'string' || resolved.trim() === '') return 'unknown';
  const text = resolved.trim();
  if (NON_REGISTRY.test(text)) return 'other'; // a dependency installed from git or a file does not come from LEAP
  let host: string;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'other';
    host = url.hostname.toLowerCase();
  } catch { return 'unknown'; }
  if (host === '') return 'unknown';
  if (PUBLIC_NPM_HOSTS.has(host)) return 'public-npm';
  if (leapHosts.has(host)) return 'leap';
  return leapHosts.size === 0 ? 'unknown' : 'other';
}

interface V1Entry { resolved?: unknown; dependencies?: Record<string, V1Entry> }

function walkV1(tree: Record<string, V1Entry> | undefined, prefix: string, hosts: ReadonlySet<string>, out: Map<string, HostClass>): void {
  for (const [name, e] of Object.entries(tree ?? {})) {
    if (!e || typeof e !== 'object') continue;
    const key = `${prefix}node_modules/${name}`;
    out.set(key, classifyResolved(e.resolved, hosts));
    walkV1(e.dependencies, key + '/', hosts, out);
  }
}

/** Host class per lockfile key of `<dir>/package-lock.json`. Throws LeapError when the lockfile is missing or unreadable. */
export function readResolvedHosts(dir: string, leapHosts: ReadonlySet<string>): Map<string, HostClass> {
  const file = path.join(path.resolve(dir), 'package-lock.json');
  if (!existsSync(file)) throw new LeapError('LOCKFILE_MISSING', 'no package-lock.json');
  let parsed: unknown;
  try { parsed = JSON.parse(stripBom(readFileSync(file, 'utf8'))); } catch { throw new LeapError('LOCKFILE_UNREADABLE', 'package-lock.json is not valid JSON'); }
  const out = new Map<string, HostClass>();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  const lock = parsed as { lockfileVersion?: unknown; packages?: Record<string, { resolved?: unknown }>; dependencies?: Record<string, V1Entry> };
  if (lock.lockfileVersion === 1) {
    walkV1(lock.dependencies, '', leapHosts, out);
    return out;
  }
  for (const [key, p] of Object.entries(lock.packages ?? {})) {
    if (key === '' || !p || typeof p !== 'object') continue;
    out.set(key, classifyResolved(p.resolved, leapHosts));
  }
  return out;
}
