import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { sha256Hex } from '../core/canonical.js';

/**
 * MANIFEST.sha256 of the portable bundle (T46, SPEC phase 3 sections 6.3 and 8.3; risk R-09).
 *
 * Format: one line per regular file, `<64 lower-case hex>  <relative path with "/">` (two spaces, the layout `sha256sum -c` reads), sorted by
 * UTF-16 code unit, LF line ends, a final newline, the manifest itself not listed. Symbolic links are neither followed nor listed
 * (npm creates node_modules/.bin links on POSIX; the bundle is built for Windows VDIs, where none exist). A path with a line break is refused.
 *
 * `buildManifest` and `verifyManifest` only READ the folder. scripts/make-portable.mjs (integrator) calls `buildManifest(out)` and writes `.text`.
 * A tamper test: a changed or removed file is a mismatch; an EXTRA file counts only inside the folders the program loads code or data from
 * (dist, data, node_modules, ops); a file an operator drops next to the bundle (an evidence file, Thumbs.db) does not.
 */
export const MANIFEST_NAME = 'MANIFEST.sha256';
/** Folders from which NEXUS loads code, rules or hooks: an unlisted file in one of them is a mismatch. */
export const GUARDED_DIRS = ['dist', 'data', 'node_modules', 'ops'] as const;
const OS_LITTER = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

export interface ManifestEntry { path: string; sha256: string }
export interface Manifest { entries: ManifestEntry[]; text: string }

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (abs: string, rel: string): void => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      const childAbs = path.join(abs, e.name);
      let isLink = e.isSymbolicLink();
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (!isLink && !isDir && !isFile) { // some file systems report type 0 ("unknown"): ask lstat
        const st = lstatSync(childAbs);
        isLink = st.isSymbolicLink(); isDir = st.isDirectory(); isFile = st.isFile();
      }
      if (isLink) continue;
      if (isDir) visit(childAbs, childRel);
      else if (isFile) out.push(childRel);
    }
  };
  visit(root, '');
  return out;
}

function toPosix(rel: string): string {
  return rel.split(path.sep).join('/');
}

export function buildManifest(dir: string): Manifest {
  const root = path.resolve(dir);
  const entries: ManifestEntry[] = [];
  for (const rel of walk(root)) {
    if (rel === MANIFEST_NAME) continue;
    const p = toPosix(rel);
    if (/[\r\n]/.test(p)) throw new Error('a file name with a line break cannot be listed in a manifest');
    entries.push({ path: p, sha256: sha256Hex(readFileSync(path.join(root, ...p.split('/')))) });
  }
  entries.sort((a, b) => byCodeUnit(a.path, b.path));
  return { entries, text: entries.map((e) => `${e.sha256}  ${e.path}\n`).join('') };
}

export interface ParsedManifest { entries: ManifestEntry[]; problems: string[] }

/** Parses the text of a manifest. Tolerates a BOM, CRLF and the `*` binary marker of `sha256sum -b`. Any other line is a problem. */
export function parseManifest(text: string): ParsedManifest {
  const entries: ManifestEntry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = body.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  lines.forEach((line, i) => {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (!m) { problems.push(`line ${i + 1}: not "<sha256>  <path>"`); return; }
    const p = m[2]!;
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\\') || p.split('/').some((s) => s === '..' || s === '.' || s === '')) {
      problems.push(`line ${i + 1}: unsafe path`);
      return;
    }
    if (seen.has(p)) { problems.push(`line ${i + 1}: duplicate path`); return; }
    seen.add(p);
    entries.push({ path: p, sha256: m[1]!.toLowerCase() });
  });
  if (entries.length === 0 && problems.length === 0) problems.push('the manifest is empty');
  return { entries, problems };
}

export interface ManifestVerification {
  /** True when the manifest exists, parses, and no listed file is missing or changed and no unlisted file sits in a guarded folder. */
  ok: boolean;
  /** MANIFEST.sha256 exists in the folder (false means: not a bundle). */
  present: boolean;
  /** The manifest parsed without a problem. */
  valid: boolean;
  checked: number;
  missing: string[];
  changed: string[];
  extra: string[];
  problems: string[];
}

export function verifyManifest(dir: string): ManifestVerification {
  const root = path.resolve(dir);
  const result: ManifestVerification = { ok: false, present: false, valid: false, checked: 0, missing: [], changed: [], extra: [], problems: [] };
  let text: string;
  try { text = readFileSync(path.join(root, MANIFEST_NAME), 'utf8'); } catch { return result; }
  result.present = true;
  const parsed = parseManifest(text);
  result.problems.push(...parsed.problems);
  result.valid = parsed.problems.length === 0;
  if (!result.valid) return result;
  const listed = new Set<string>();
  for (const e of parsed.entries) {
    listed.add(e.path);
    let data: Buffer;
    try { data = readFileSync(path.join(root, ...e.path.split('/'))); } catch { result.missing.push(e.path); continue; }
    result.checked++;
    if (sha256Hex(data) !== e.sha256) result.changed.push(e.path);
  }
  for (const rel of walk(root)) {
    const p = toPosix(rel);
    if (p === MANIFEST_NAME || listed.has(p)) continue;
    const top = p.split('/')[0]!;
    const base = p.split('/').pop()!.toLowerCase();
    if ((GUARDED_DIRS as readonly string[]).includes(top) && p.includes('/') && !OS_LITTER.has(base)) result.extra.push(p);
  }
  result.missing.sort(byCodeUnit); result.changed.sort(byCodeUnit); result.extra.sort(byCodeUnit);
  result.ok = result.missing.length === 0 && result.changed.length === 0 && result.extra.length === 0;
  return result;
}
