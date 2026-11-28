import semver from 'semver';

/**
 * How a declared Node.js version is classified (T17, T22). Pure; no file access.
 * - plain-major: one version such as 18, v18.19.0 or 18-alpine. The major is that number.
 * - range: a semver range such as >=16 or ^18 || ^20. The major is the LOWEST major the range allows
 *   (the service may be running on it, so the plan from there covers every later major).
 * - unusual: anything else (lts/*, latest, a variable, no lower bound, text that is not a version). The major is null: NEXUS does not guess.
 */
export type VersionClass = 'plain-major' | 'range' | 'unusual';
export interface ResolvedVersion { class: VersionClass; major: number | null; reason?: string }

const PLAIN = /^v?(\d+)(?:\.\d+){0,2}(?:-[A-Za-z][\w.-]*)?$/;

export function resolveDeclared(raw: string): ResolvedVersion {
  const s = raw.trim().replace(/^['"]|['"]$/g, '').trim();
  if (s === '') return { class: 'unusual', major: null, reason: 'empty' };
  if (/\$/.test(s)) return { class: 'unusual', major: null, reason: 'contains a variable' };
  const plain = PLAIN.exec(s);
  if (plain) return { class: 'plain-major', major: Number(plain[1]) };
  const range = semver.validRange(s);
  if (range === null) return { class: 'unusual', major: null, reason: 'not a version or a semver range' };
  if (range === '*' || range === '') return { class: 'unusual', major: null, reason: 'matches every version' };
  const min = semver.minVersion(range);
  if (!min) return { class: 'unusual', major: null, reason: 'range allows no version' };
  if (min.major === 0 && min.minor === 0 && min.patch === 0) return { class: 'unusual', major: null, reason: 'range has no lower bound' };
  return { class: 'range', major: min.major };
}
