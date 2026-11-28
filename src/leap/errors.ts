import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Errors and file reading of F3 (T43). A LeapError message never carries file content, a rejected value or a URL: it is built from codes,
 * JSON paths, counts and base file names. The message of the thrown error is what the CLI prints after `nexus: `, so it starts with the plain
 * words the SPEC names (`cannot read catalog`, `no package-lock.json`).
 */

export type LeapCode =
  | 'USAGE' | 'CATALOG_MISSING' | 'CATALOG_UNREADABLE' | 'CATALOG_NOT_JSON' | 'CATALOG_INVALID' | 'DEPDB_UNREADABLE' | 'DEPDB_NOT_JSON' | 'DEPDB_INVALID'
  | 'FILE_TOO_LARGE' | 'LOCKFILE_MISSING' | 'LOCKFILE_UNREADABLE' | 'PACKAGE_UNREADABLE' | 'OUT_REFUSED';

export interface Issue { path: string; message: string }

export class LeapError extends Error {
  constructor(readonly code: LeapCode, message: string, readonly issues: Issue[] = []) {
    super(message);
    this.name = 'LeapError';
  }
}

export const MAX_INPUT_BYTES = 50 * 1024 * 1024;
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export type InputKind = 'catalog' | 'depdb';

/** Read and parse one operator-named JSON input (the catalog or the dependency database). BOM and CRLF are tolerated; nothing of the content is echoed. */
export function readJsonInput(file: string, kind: InputKind): unknown {
  const base = path.basename(file);
  const unreadable = kind === 'catalog' ? 'CATALOG_UNREADABLE' : 'DEPDB_UNREADABLE';
  const label = kind === 'catalog' ? 'catalog' : 'dependency database';
  if (!existsSync(file)) throw new LeapError(kind === 'catalog' ? 'CATALOG_MISSING' : 'DEPDB_UNREADABLE', `cannot read ${label} ${base} (the file was not found)`);
  let size: number;
  try {
    const st = statSync(file);
    if (!st.isFile()) throw new LeapError(unreadable, `cannot read ${label} ${base} (it is not a file)`);
    size = st.size;
  } catch (e) {
    if (e instanceof LeapError) throw e;
    throw new LeapError(unreadable, `cannot read ${label} ${base}`);
  }
  if (size > MAX_INPUT_BYTES) throw new LeapError('FILE_TOO_LARGE', `FILE_TOO_LARGE: the ${label} ${base} is larger than 50 MiB`);
  let text: string;
  try { text = stripBom(readFileSync(file, 'utf8')); } catch { throw new LeapError(unreadable, `cannot read ${label} ${base}`); }
  try { return JSON.parse(text) as unknown; } catch {
    throw new LeapError(kind === 'catalog' ? 'CATALOG_NOT_JSON' : 'DEPDB_NOT_JSON', `the ${label} ${base} is not valid JSON (its content is not shown)`);
  }
}

/** The first `limit` issues as text: `path: message; path: message; and N more`. */
export function describeIssueList(issues: readonly Issue[], limit = 5): string {
  const parts = issues.slice(0, limit).map((i) => `${i.path}: ${i.message}`);
  if (issues.length > limit) parts.push(`and ${issues.length - limit} more`);
  return parts.join('; ');
}
