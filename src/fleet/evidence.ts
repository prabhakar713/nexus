import path from 'node:path';
import { canonicalJson, sha256Hex } from '../core/canonical.js';
import { validateOutcomes } from '../memory/outcomes.js';
import { nodeFs, type FsPort } from './ports.js';

/**
 * Read-only readers of the evidence a gate points at (T44, SPEC 2.3, 4.3, 4.7). Evidence lives OUTSIDE every service repository; nothing here writes.
 *  - the canonical hash of baseline/scenarios.json (G1 binding): sha256Hex(canonicalJson(parsed file)), unchanged by formatting, CRLF or key order;
 *  - the compare output file (G6): verdict, complete and the sha256 of its canonical JSON (the `compare-sha256` binding);
 *  - runs/old and runs/new scenario-results files present and valid (DOD-07);
 *  - outcomes.json present, valid, every outcome with approvedBy (DOD-08).
 * Values from the files are never copied into results: only hashes, verdict words, booleans and counts.
 */

function readJson(file: string, fs: FsPort): { ok: true; value: unknown } | { ok: false; reason: 'MISSING' | 'UNREADABLE' } {
  let text: string;
  try { text = fs.readFileSync(file).toString('utf8'); } catch (e) {
    return { ok: false, reason: typeof e === 'object' && e !== null && (e as { code?: string }).code === 'ENOENT' ? 'MISSING' : 'UNREADABLE' };
  }
  try { return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, '')) }; } catch { return { ok: false, reason: 'UNREADABLE' }; }
}

export function scenariosPath(evidenceDir: string): string { return path.join(evidenceDir, 'baseline', 'scenarios.json'); }

/** The canonical sha256 of baseline/scenarios.json, or a reason. */
export function readScenariosHash(evidenceDir: string, fs: FsPort = nodeFs): { ok: true; sha256: string } | { ok: false; reason: 'MISSING' | 'UNREADABLE' } {
  const r = readJson(scenariosPath(evidenceDir), fs);
  if (!r.ok) return r;
  try { return { ok: true, sha256: sha256Hex(canonicalJson(r.value)) }; } catch { return { ok: false, reason: 'UNREADABLE' }; }
}

export type CompareRead =
  | { ok: true; verdict: 'CLEAN' | 'FINDINGS' | 'INCONCLUSIVE'; complete: boolean; sha256: string }
  | { ok: false; reason: 'MISSING' | 'UNREADABLE' | 'INVALID' };

/** Reads a `nexus-compare` output file. */
export function readCompareFile(file: string, fs: FsPort = nodeFs): CompareRead {
  const r = readJson(file, fs);
  if (!r.ok) return r;
  const v = r.value;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'INVALID' };
  const o = v as Record<string, unknown>;
  if (o.kind !== 'nexus-compare' || (o.verdict !== 'CLEAN' && o.verdict !== 'FINDINGS' && o.verdict !== 'INCONCLUSIVE') || typeof o.complete !== 'boolean') return { ok: false, reason: 'INVALID' };
  try { return { ok: true, verdict: o.verdict, complete: o.complete, sha256: sha256Hex(canonicalJson(v)) }; } catch { return { ok: false, reason: 'INVALID' }; }
}

const HEX64 = /^[0-9a-f]{64}$/;
const RESULT_KEYS = ['id', 'status', 'headers', 'bodySha256', 'durationMs'];
const TOP_KEYS = ['schema', 'kind', 'service', 'runtime', 'recordedAt', 'harness', 'results'];

/** True when the value is a valid `nexus-scenario-results` document (exactly the whitelisted keys: no bodies, no header values). */
export function isValidScenarioResults(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !TOP_KEYS.includes(k))) return false;
  if (o.schema !== 1 || o.kind !== 'nexus-scenario-results' || typeof o.service !== 'string') return false;
  const rt = o.runtime;
  if (rt === null || typeof rt !== 'object' || Array.isArray(rt)) return false;
  const rr = rt as Record<string, unknown>;
  if (typeof rr.label !== 'string' || typeof rr.nodeVersion !== 'string' || !Number.isInteger(rr.nodeMajor)) return false;
  if (!Array.isArray(o.results)) return false;
  const ids = new Set<string>();
  for (const r of o.results) {
    if (r === null || typeof r !== 'object' || Array.isArray(r)) return false;
    const x = r as Record<string, unknown>;
    if (Object.keys(x).some((k) => !RESULT_KEYS.includes(k)) || RESULT_KEYS.some((k) => !(k in x))) return false;
    if (typeof x.id !== 'string' || ids.has(x.id)) return false;
    ids.add(x.id);
    if (!Number.isInteger(x.status) || ((x.status as number) !== 0 && ((x.status as number) < 100 || (x.status as number) > 599))) return false;
    if (!Array.isArray(x.headers) || x.headers.some((h) => typeof h !== 'string')) return false;
    if (typeof x.bodySha256 !== 'string' || !HEX64.test(x.bodySha256)) return false;
    if (!Number.isInteger(x.durationMs) || (x.durationMs as number) < 0) return false;
  }
  return true;
}

export interface RunsRead { ok: boolean; missing: string[] }

/** DOD-07 part: runs/old and runs/new scenario-results files exist and are valid. `missing` lists "runs/old" and/or "runs/new". */
export function readRuns(evidenceDir: string, fs: FsPort = nodeFs): RunsRead {
  const missing: string[] = [];
  for (const which of ['old', 'new']) {
    const r = readJson(path.join(evidenceDir, 'runs', which, 'scenario-results.json'), fs);
    if (!r.ok || !isValidScenarioResults(r.value)) missing.push(`runs/${which}`);
  }
  return { ok: missing.length === 0, missing };
}

export type OutcomesRead = { ok: true; count: number; allApproved: boolean } | { ok: false; reason: 'MISSING' | 'INVALID' };

/** DOD-08 part: outcomes.json exists, validates (SPEC 5.4) and each outcome has approvedBy. */
export function readOutcomesForDod(evidenceDir: string, fs: FsPort = nodeFs): OutcomesRead {
  const r = readJson(path.join(evidenceDir, 'outcomes.json'), fs);
  if (!r.ok) return { ok: false, reason: r.reason === 'MISSING' ? 'MISSING' : 'INVALID' };
  const v = validateOutcomes(r.value);
  if (!v.ok) return { ok: false, reason: 'INVALID' };
  return { ok: true, count: v.outcomes.outcomes.length, allApproved: v.outcomes.outcomes.every((o) => o.approvedBy !== null) };
}
