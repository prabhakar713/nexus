import fg from 'fast-glob';
import { lstatSync, readFileSync, statSync } from 'node:fs';

export const SOURCE_GLOB = ['**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}'];
export const SOURCE_IGNORE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.git/**', '**/*.d.ts'];

/** Source files under root, relative paths, sorted. Never follows symlinks; skips generated and vendored directories. */
export async function listSourceFiles(root: string): Promise<string[]> {
  return (await fg(SOURCE_GLOB, { cwd: root, ignore: SOURCE_IGNORE, onlyFiles: true, followSymbolicLinks: false })).sort();
}

/** Files under root matching the glob patterns (dotfiles included), relative, sorted. Never follows symlinks. */
export async function listMatching(root: string, glob: string[], ignore: string[]): Promise<string[]> {
  return (await fg(glob, { cwd: root, ignore, onlyFiles: true, followSymbolicLinks: false, dot: true })).sort();
}

/** Files larger than this are skipped and reported (generated bundles, data dumps); parsing them is slow and rarely meaningful. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export interface SkippedFile { file: string; reason: string }

export type FileState = 'ok' | 'skipped' | 'error';
/** Per-file status reported in JSON by every command that processes files (T20). */
export interface FileStatus { file: string; status: FileState; reason?: string }

export type SourceRead =
  | { status: 'ok'; text: string; bom: boolean; bytes: Buffer }
  | { status: 'skipped'; reason: string };

/**
 * Read a source file for analysis. Symbolic links, files over 2 MiB and files that are not valid UTF-8 are skipped (never silently):
 * a rewrite of text that does not round-trip would change bytes outside the edit. The byte-order mark is split off, so offsets refer to the body.
 */
export function readSourceFile(abs: string): SourceRead {
  if (lstatSync(abs).isSymbolicLink()) return { status: 'skipped', reason: 'symbolic link' };
  if (statSync(abs).size > MAX_FILE_BYTES) return { status: 'skipped', reason: 'larger than 2 MiB' };
  const bytes = readFileSync(abs);
  const decoded = bytes.toString('utf8');
  if (!Buffer.from(decoded, 'utf8').equals(bytes)) return { status: 'skipped', reason: 'not valid UTF-8' };
  const bom = decoded.startsWith('\uFEFF');
  return { status: 'ok', text: bom ? decoded.slice(1) : decoded, bom, bytes };
}
