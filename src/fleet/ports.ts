import {
  appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { checkBaseline } from '../baseline/check.js';
import { buildInventory } from '../inventory/registry.js';

/**
 * Ports of the fleet and memory features (T44, T45): the places where a test can inject a fake, and where this worker's code meets code
 * written by another worker (the baseline check of wb2-baseline-leap, the inventory of wb1-inventory).
 *
 * 1. FsPort: the few file system calls that write the ledger, the journal and the memory files. A test injects a failing implementation
 *    to prove the antivirus/network-share retry (SPEC 4.3: EBUSY, EPERM, EACCES, 3 retries with 200 ms pauses).
 * 2. BaselineCheckPort: the `baseline-ready` gate (G1) and DOD-07 call the baseline check THROUGH this port. The default port calls checkBaseline of
 *    src/baseline/check.ts in-process (static import; integrated by T44 after the baseline worker's code existed). When the check throws or returns a shape
 *    that is not understood the port reports `available: false` and every gate that needs it REFUSES (fail closed).
 * 3. InventoryCountsPort: counts of routes, consumers and jobs for the profile extractor (names and numbers only). Default: buildInventory of
 *    src/inventory/registry.ts, in-process; a failure -> null (the profile then carries `inventoryCounts: null` and `learn` warns INVENTORY_UNAVAILABLE).
 */

export interface FsPort {
  /** Raw bytes (a UTF-8 BOM is kept: callers decode with toString('utf8') and see U+FEFF). */
  readFileSync(file: string): Buffer;
  appendFileSync(file: string, data: string): void;
  /** flag 'wx' fails with EEXIST when the file exists. */
  writeFileSync(file: string, data: string, flag?: 'w' | 'wx'): void;
  renameSync(from: string, to: string): void;
  unlinkSync(file: string): void;
  statSync(file: string): { mtimeMs: number; size: number };
  existsSync(file: string): boolean;
  mkdirSync(dir: string): void;
  readdirSync(dir: string): string[];
  /** Blocks for ms milliseconds (used between retries). */
  sleepSync(ms: number): void;
}

export const nodeFs: FsPort = {
  readFileSync: (f) => readFileSync(f),
  appendFileSync: (f, d) => appendFileSync(f, d, 'utf8'),
  writeFileSync: (f, d, flag = 'w') => writeFileSync(f, d, { encoding: 'utf8', flag }),
  renameSync: (a, b) => renameSync(a, b),
  unlinkSync: (f) => unlinkSync(f),
  statSync: (f) => { const s = statSync(f); return { mtimeMs: s.mtimeMs, size: s.size }; },
  existsSync: (f) => existsSync(f),
  mkdirSync: (d) => { mkdirSync(d, { recursive: true }); },
  readdirSync: (d) => readdirSync(d),
  sleepSync: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
};

/** Errors that mean "the file is busy" on Windows (antivirus, a network share). */
export const RETRYABLE_CODES: readonly string[] = ['EBUSY', 'EPERM', 'EACCES'];
export const RETRY_PAUSES = 3;
export const RETRY_PAUSE_MS = 200;

export function errorCode(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null && 'code' in e && typeof (e as { code: unknown }).code === 'string' ? (e as { code: string }).code : undefined;
}

/**
 * Runs `op`; on EBUSY/EPERM/EACCES retries up to RETRY_PAUSES times with RETRY_PAUSE_MS pauses. `settled` (optional) is asked before each retry whether the
 * failed operation in fact completed (a partial or late write), so an append is never doubled. Throws the last error.
 */
export function withRetry<T>(fs: FsPort, op: () => T, settled?: () => boolean): T {
  let last: unknown;
  for (let attempt = 0; attempt <= RETRY_PAUSES; attempt++) {
    if (attempt > 0) {
      fs.sleepSync(RETRY_PAUSE_MS);
      if (settled && settled()) return undefined as T;
    }
    try { return op(); } catch (e) {
      last = e;
      const code = errorCode(e);
      if (code === undefined || !RETRYABLE_CODES.includes(code)) throw e;
    }
  }
  throw last;
}

/* ---------------------------------- baseline check port ---------------------------------- */

export interface BaselineCheckRequest {
  /** The service directory (resolved from fleet.json; read-only for the check). */
  serviceDir: string;
  /** The evidence directory given with --evidence. */
  evidenceDir: string;
}

export interface BaselineUnmet {
  /** Requirement id, for example BL-02. */
  id: string;
  /** Reason code, for example INTERVIEW_INCOMPLETE (null when the check gave none). */
  code: string | null;
}

export type BaselineCheckResult =
  | { available: true; verdict: 'READY' | 'NOT_READY'; complete: boolean; unmet: BaselineUnmet[] }
  | { available: false; reason: string };

export type BaselineCheckPort = (request: BaselineCheckRequest) => Promise<BaselineCheckResult> | BaselineCheckResult;

export const BASELINE_UNAVAILABLE_REASON = 'baseline check unavailable';

/** The port that always reports "unavailable" (what the default port returns when src/baseline/check.js is not part of the build). */
export const unavailableBaselineCheck: BaselineCheckPort = () => ({ available: false, reason: BASELINE_UNAVAILABLE_REASON });

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Turns whatever the baseline module returned into a BaselineCheckResult, or null when the shape is not understood.
 * Accepted: { verdict: 'READY'|'NOT_READY', complete?, unmet: string[] | {id, code?}[], requirements?: {id, code?}[] } (the `nexus-baseline-check` document of SPEC 2.5).
 */
export function normalizeBaselineReport(report: unknown): BaselineCheckResult | null {
  const r = asRecord(report);
  if (r === null) return null;
  const verdict = r.verdict;
  if (verdict !== 'READY' && verdict !== 'NOT_READY') return null;
  const codeOf = new Map<string, string | null>();
  if (Array.isArray(r.requirements)) {
    for (const q of r.requirements) {
      const qr = asRecord(q);
      if (qr !== null && typeof qr.id === 'string') codeOf.set(qr.id, typeof qr.code === 'string' ? qr.code : null);
    }
  }
  const unmet: BaselineUnmet[] = [];
  if (Array.isArray(r.unmet)) {
    for (const u of r.unmet) {
      if (typeof u === 'string') unmet.push({ id: u, code: codeOf.get(u) ?? null });
      else {
        const ur = asRecord(u);
        if (ur !== null && typeof ur.id === 'string') unmet.push({ id: ur.id, code: typeof ur.code === 'string' ? ur.code : (codeOf.get(ur.id) ?? null) });
      }
    }
  }
  return { available: true, verdict, complete: r.complete === false ? false : true, unmet };
}

/** Default port: the real baseline check of src/baseline/check.ts (called in-process, read-only). Any failure (it throws, unknown result shape) is "unavailable": the gate refuses (fail closed). */
export const defaultBaselineCheck: BaselineCheckPort = (request) => {
  try {
    return normalizeBaselineReport(checkBaseline(request.serviceDir, request.evidenceDir)) ?? { available: false, reason: BASELINE_UNAVAILABLE_REASON };
  } catch {
    return { available: false, reason: BASELINE_UNAVAILABLE_REASON };
  }
};

/* ---------------------------------- inventory counts port ---------------------------------- */

export interface InventoryCounts { 'http-route': number; 'message-consumer': number; 'scheduled-job': number }
export type InventoryCountsPort = (serviceDir: string) => Promise<InventoryCounts | null> | InventoryCounts | null;

export const unavailableInventoryCounts: InventoryCountsPort = () => null;

/** Default port: `buildInventory(dir, ...)` of src/inventory/registry.ts, counts only. Any failure is "unavailable" (null). */
export const defaultInventoryCounts: InventoryCountsPort = (serviceDir) => {
  try {
    const result = buildInventory(serviceDir, { kind: 'auto', literals: 'safe', includeTests: false, categories: null });
    const byCategory = result.doc.summary.byCategory as unknown as Record<string, number>;
    const n = (k: string): number => (typeof byCategory[k] === 'number' ? byCategory[k]! : 0);
    return { 'http-route': n('http-route'), 'message-consumer': n('message-consumer'), 'scheduled-job': n('scheduled-job') };
  } catch {
    return null;
  }
};
