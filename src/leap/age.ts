/**
 * Catalog freshness (SPEC 3.5). NEXUS is offline, so freshness is the only protection against a package removed from LEAP after the export.
 * `ageDays = floor((now - exportedAt) / 86 400 000)`; stale when above the limit; an export dated after `now` has no age and is reported separately.
 */
export const DAY_MS = 86_400_000;
export const DEFAULT_MAX_AGE_DAYS = 30;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

const daysIn = (y: number, m: number): number => [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

/** An ISO-8601 instant with `Z` or an offset, as milliseconds; null when it is not one (including impossible dates such as February 30). */
export function parseIsoInstant(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const m = ISO_RE.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || h > 23 || mi > 59 || s > 59) return null;
  const off = m[7]!;
  if (off !== 'Z') {
    const oh = Number(off.slice(1, 3)), om = Number(off.slice(4, 6));
    if (oh > 23 || om > 59) return null;
  }
  const t = Date.parse(text);
  return Number.isNaN(t) ? null : t;
}

export interface Freshness { ageDays: number | null; stale: boolean; future: boolean }

export function freshness(exportedAtMs: number, nowMs: number, maxAgeDays: number): Freshness {
  if (exportedAtMs > nowMs) return { ageDays: null, stale: false, future: true };
  const ageDays = Math.floor((nowMs - exportedAtMs) / DAY_MS);
  return { ageDays, stale: ageDays > maxAgeDays, future: false };
}
