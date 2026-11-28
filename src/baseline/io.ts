import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { resolveOut, SafeOutError } from '../core/safe-out.js';
import { BaselineError, MAX_EVIDENCE_FILE_BYTES, type BaselineCode } from './schema.js';

/**
 * File access of F2 (T42). Rules (SPEC 2.8): NEXUS reads only the files it names, never lists anything but `test-results/` and `characterization/`,
 * never follows a symbolic link, refuses a file over 5 MiB, writes with `wx` (never overwrites) after the standard egress check.
 * No function here prints; errors are BaselineError with a code and a message that never carries file content.
 */

export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export type EvidenceRead =
  | { status: 'ok'; text: string }
  | { status: 'missing' }
  | { status: 'error'; code: BaselineCode; message: string };

/** Read one named evidence file as text (BOM tolerated, CRLF kept). Never throws. */
export function readEvidenceText(file: string, limit = MAX_EVIDENCE_FILE_BYTES): EvidenceRead {
  let st;
  try { st = lstatSync(file); } catch { return { status: 'missing' }; }
  if (st.isSymbolicLink()) return { status: 'error', code: 'SYMLINK_REFUSED', message: `${path.basename(file)} is a symbolic link; NEXUS does not follow links` };
  if (!st.isFile()) return { status: 'error', code: 'NOT_JSON', message: `${path.basename(file)} is not a file` };
  if (st.size > limit) return { status: 'error', code: 'FILE_TOO_LARGE', message: `${path.basename(file)} is larger than ${Math.round(limit / 1048576)} MiB` };
  try { return { status: 'ok', text: stripBom(readFileSync(file, 'utf8')) }; } catch { return { status: 'error', code: 'NOT_JSON', message: `${path.basename(file)} cannot be read` }; }
}

export type JsonRead =
  | { status: 'ok'; value: unknown; text: string }
  | { status: 'missing' }
  | { status: 'error'; code: BaselineCode; message: string };

export function readEvidenceJson(file: string): JsonRead {
  const r = readEvidenceText(file);
  if (r.status !== 'ok') return r;
  try { return { status: 'ok', value: JSON.parse(r.text) as unknown, text: r.text }; } catch {
    return { status: 'error', code: 'NOT_JSON', message: `${path.basename(file)} is not valid JSON` };
  }
}

/** Names matching `<prefix>-NNN.json` in a folder, with their numbers, sorted by number. Reads the folder listing only. */
export function listNumbered(dir: string, prefix: 'TR' | 'CT'): Array<{ n: number; id: string; file: string }> {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const re = new RegExp(`^${prefix}-(\\d{3,})\\.json$`);
  const out: Array<{ n: number; id: string; file: string }> = [];
  for (const name of names) {
    const m = re.exec(name);
    if (m) out.push({ n: Number(m[1]), id: `${prefix}-${m[1]}`, file: path.join(dir, name) });
  }
  return out.sort((a, b) => a.n - b.n || (a.id < b.id ? -1 : 1));
}

export function nextNumber(dir: string, prefix: 'TR' | 'CT'): number {
  const all = listNumbered(dir, prefix);
  return all.length === 0 ? 1 : all[all.length - 1]!.n + 1;
}

export const formatId = (prefix: 'TR' | 'CT', n: number): string => `${prefix}-${String(n).padStart(3, '0')}`;

/** Serialise an evidence document: two-space indent, `\n` ending, standard egress check first. */
export function serialiseEvidence(value: unknown): string {
  const egress = egressCheck(value, { mode: 'standard' });
  if (!egress.ok) throw new BaselineError('EGRESS_REFUSED', egressRefusal(egress));
  return JSON.stringify(value, null, 2) + '\n';
}

/** Write a new file with `wx`: an existing file is never touched (FILE_EXISTS). */
export function writeNewFile(file: string, text: string): void {
  try { writeFileSync(file, text, { flag: 'wx' }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new BaselineError('FILE_EXISTS', `${path.basename(file)} already exists; evidence is never overwritten (move the old file aside if it must be replaced)`);
    throw new BaselineError('OUT_REFUSED', `cannot write ${path.basename(file)}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
  }
}

/** Create `<evidence>/<sub...>` folders (only below the evidence folder, which must exist). */
export function ensureDir(dir: string): void {
  try { mkdirSync(dir, { recursive: true }); } catch (e) { throw new BaselineError('OUT_REFUSED', `cannot create ${path.basename(dir)}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`); }
}

/**
 * The evidence folder must be outside the service directory (F2-A16): EVIDENCE_INSIDE_PROJECT otherwise. A folder that contains the service is refused
 * as well. The parent of a new evidence folder must exist (EVIDENCE_PARENT_MISSING). A symbolic link as the folder itself is resolved first.
 * Returns the absolute path. Creates nothing.
 */
export function resolveEvidence(dir: string, evidence: string, opts: { mustExist: boolean }): string {
  if (typeof evidence !== 'string' || evidence.trim() === '') throw new BaselineError('USAGE', 'give the evidence folder with --evidence');
  let target = path.resolve(evidence);
  const attempt = (candidate: string): string => {
    try { return resolveOut(candidate, { projectDirs: [dir], kind: 'dir' }); } catch (e) {
      if (!(e instanceof SafeOutError)) throw e;
      if (e.code === 'OUT_INSIDE_PROJECT' || e.code === 'OUT_CONTAINS_PROJECT') throw new BaselineError('EVIDENCE_INSIDE_PROJECT', 'the evidence folder must be outside the service directory (and must not contain it)');
      if (e.code === 'OUT_PARENT_MISSING') throw new BaselineError('EVIDENCE_PARENT_MISSING', 'the parent of the evidence folder does not exist (a typo would otherwise create a stray tree)');
      if (e.code === 'OUT_SYMLINK') throw e;
      throw new BaselineError('OUT_REFUSED', e.message);
    }
  };
  try { target = attempt(target); } catch (e) {
    if (e instanceof SafeOutError && e.code === 'OUT_SYMLINK') { try { target = attempt(realpathSync.native(target)); } catch (e2) { if (e2 instanceof BaselineError) throw e2; throw new BaselineError('OUT_REFUSED', 'the evidence folder is a link that cannot be resolved'); } }
    else throw e;
  }
  if (opts.mustExist) {
    let st;
    try { st = lstatSync(target); } catch { st = null; }
    if (st === null || !st.isDirectory()) throw new BaselineError('EVIDENCE_NOT_FOUND', 'the evidence folder does not exist');
  }
  return target;
}

export interface EvidencePaths {
  root: string;
  baseline: string;
  manifest: string;
  interview: string;
  scenarios: string;
  signoff: string;
  coverage: string;
  testResults: string;
  characterization: string;
  runs: string;
  outcomes: string;
}

export function evidencePaths(root: string): EvidencePaths {
  const baseline = path.join(root, 'baseline');
  return {
    root, baseline,
    manifest: path.join(baseline, 'baseline.json'),
    interview: path.join(baseline, 'interview-notes.md'),
    scenarios: path.join(baseline, 'scenarios.json'),
    signoff: path.join(baseline, 'scenarios-signoff.json'),
    coverage: path.join(baseline, 'coverage.json'),
    testResults: path.join(baseline, 'test-results'),
    characterization: path.join(baseline, 'characterization'),
    runs: path.join(root, 'runs'),
    outcomes: path.join(root, 'outcomes.json'),
  };
}

export const rel = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

// ---- the service directory (read-only) ------------------------------------------------------------------------------------------

export interface ServicePackage { name: string | null; enginesNode: string | null }

/** `package.json` of the service: its name and `engines.node` only. A BOM is accepted. Unreadable is an error (exit 2). */
export function readServicePackage(dir: string): ServicePackage {
  const file = path.join(dir, 'package.json');
  if (!existsSync(file)) throw new BaselineError('PACKAGE_UNREADABLE', 'package.json was not found in the service directory');
  const r = readEvidenceText(file, 8 * 1024 * 1024);
  if (r.status !== 'ok') throw new BaselineError('PACKAGE_UNREADABLE', 'package.json cannot be read');
  let parsed: unknown;
  try { parsed = JSON.parse(r.text); } catch { throw new BaselineError('PACKAGE_UNREADABLE', 'package.json is not valid JSON'); }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BaselineError('PACKAGE_UNREADABLE', 'package.json is not an object');
  const p = parsed as { name?: unknown; engines?: unknown };
  const engines = p.engines !== null && typeof p.engines === 'object' ? (p.engines as { node?: unknown }).node : undefined;
  return { name: typeof p.name === 'string' ? p.name : null, enginesNode: typeof engines === 'string' ? engines : null };
}

/** The one major among 14..23 that an `engines.node` range allows, or null when it allows none or several (ambiguous). */
export function unambiguousMajor(range: string | null): number | null {
  if (range === null || semver.validRange(range) === null) return null;
  const hits: number[] = [];
  for (let m = 14; m <= 23; m++) {
    try { if (semver.intersects(range, `${m}.x`)) hits.push(m); } catch { return null; }
  }
  return hits.length === 1 ? hits[0]! : null;
}
