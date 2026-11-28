import type { SelftestDocument } from './types.js';

/** `--format text`: one line per check (id, name, status, code), the verdict and the summary. Closed vocabulary only, like the JSON. */
export function renderText(doc: SelftestDocument): string {
  const lines = [`nexus selftest: ${doc.verdict}`, ''];
  const width = Math.max(...doc.checks.map((c) => c.name.length));
  for (const c of doc.checks) lines.push(`${c.id}  ${c.name.padEnd(width)}  ${c.status.padEnd(6)}  ${c.code ?? '-'}${c.required ? '' : '  (optional)'}`);
  const s = doc.summary;
  lines.push('', `ok ${s.ok}, warn ${s.warn}, fail ${s.fail}, notRun ${s.notRun}`, '');
  return lines.join('\n');
}

/**
 * Defence in depth behind the closed vocabulary of the document (SPEC 6.4 rule 1): returns the reason when the serialised text holds one of the
 * forbidden absolute paths (substring, case-insensitive on every platform: the safe direction) or a forbidden name as a whole JSON string value.
 * It returns the KIND of leak, never the value.
 */
export function findLeak(doc: unknown, forbidden: { paths: readonly string[]; names: readonly string[] }): 'path' | 'name' | null {
  const text = JSON.stringify(doc).toLowerCase();
  const slashed = (p: string): string => JSON.stringify(p).slice(1, -1).toLowerCase(); // as JSON would escape a backslash
  for (const p of forbidden.paths) {
    if (p.length >= 3 && (text.includes(p.toLowerCase()) || text.includes(slashed(p)))) return 'path';
  }
  const names = new Set(forbidden.names.filter((n) => n.length >= 1).map((n) => n.toLowerCase()));
  const walk = (v: unknown): boolean => {
    if (typeof v === 'string') return names.has(v.toLowerCase());
    if (Array.isArray(v)) return v.some(walk);
    if (v !== null && typeof v === 'object') return Object.entries(v).some(([k, x]) => names.has(k.toLowerCase()) || walk(x));
    return false;
  };
  return walk(doc) ? 'name' : null;
}
