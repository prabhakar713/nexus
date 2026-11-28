import path from 'node:path';
import type { ChainEntry, NewEntry } from '../core/hashchain.js';
import { egressCheck } from '../core/egress.js';
import { appendUnderLock } from '../fleet/ledger.js';
import {
  defaultInventoryCounts, nodeFs, withRetry, type FsPort, type InventoryCountsPort,
} from '../fleet/ports.js';
import { Refusal } from '../fleet/refusal.js';
import { JOURNAL_FILE, JOURNAL_LOCK } from './schema.js';
import { readStore, requireHealthy, type Store } from './store.js';

/**
 * Writing to a memory folder (T45, SPEC 5.6 step 8). EVERY write command goes through `commitMemory`:
 *   1. `journal.lock` is created with the `wx` flag (a second writer is refused LEDGER_LOCKED, the lock is never removed automatically);
 *   2. inside the lock the folder is read and verified again (`readStore` + `requireHealthy`): nothing is written on top of a folder that does not verify;
 *   3. the command's `build` callback returns the files to change and the journal entries; it may throw a Refusal (nothing written);
 *   4. every text about to be written is checked by the egress check (standard) and the canary list (LABEL_REJECTED, value never echoed);
 *   5. changed facts files: `<name>.tmp` then `rename` over the target (atomic replacement); new proposal files: the `wx` flag;
 *   6. the journal entry is appended LAST (so a crash in between leaves PROJECTION_MISMATCH, recoverable with `git checkout .` and a re-run).
 * Every file operation goes through the FsPort retry (EBUSY, EPERM, EACCES: 3 retries, 200 ms).
 */

export interface MemoryDeps {
  fs: FsPort;
  clock: () => Date;
  /** Counts for the profile extractor (names and numbers only). */
  inventory: InventoryCountsPort;
  /** `detect` in-process for `suggest --scan`. */
  detect: DetectPort;
}

export interface DetectedFinding { file: string; line: number; ruleId: string }
export type DetectPort = (dir: string) => Promise<{ findings: DetectedFinding[] }>;

export const defaultDetect: DetectPort = async (dir) => {
  const mod = await import('../detect/index.js');
  const report = await mod.detectInDir(dir);
  return { findings: report.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId })) };
};

export function defaultMemoryDeps(): MemoryDeps {
  return { fs: nodeFs, clock: () => new Date(), inventory: defaultInventoryCounts, detect: defaultDetect };
}

export function withMemoryDeps(deps: Partial<MemoryDeps> | undefined): MemoryDeps {
  return { ...defaultMemoryDeps(), ...(deps ?? {}) };
}

export interface FileWrite {
  /** Path relative to the memory folder, with `/` separators. */
  rel: string;
  text: string;
  /** replace: tmp + rename over an existing file (or a new one). create: `wx`, an existing file is a refusal. */
  mode: 'replace' | 'create';
}

export interface MemoryPlan<T> {
  writes: FileWrite[];
  entries: NewEntry[];
  result: T;
}

export interface BuildContext { store: Store; actor: string; ts: string }

function guardEgress(text: string, rel: string): void {
  const r = egressCheck(text, { mode: 'standard' });
  if (!r.ok) throw new Refusal('LABEL_REJECTED', `refusing to write ${rel}: possible secret in the content (${r.code.toLowerCase().replace(/_/g, ' ')})`);
}

function applyWrite(fs: FsPort, dir: string, w: FileWrite): void {
  const target = path.join(dir, ...w.rel.split('/'));
  fs.mkdirSync(path.dirname(target));
  if (w.mode === 'create') {
    try {
      withRetry(fs, () => fs.writeFileSync(target, w.text, 'wx'));
    } catch {
      throw new Refusal('LEDGER_WRITE_FAILED', `${w.rel} could not be created (it exists or is locked by another program)`);
    }
    return;
  }
  const tmp = `${target}.tmp`;
  try {
    withRetry(fs, () => fs.writeFileSync(tmp, w.text, 'w'));
    withRetry(fs, () => fs.renameSync(tmp, target));
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* nothing left to clean */ }
    throw new Refusal('LEDGER_WRITE_FAILED', `${w.rel} could not be replaced (file locked by another program?): nothing was journaled; run \`nexus memory verify\``);
  }
}

/**
 * Runs `build` on the verified store inside the lock; see the module comment. Returns the plan's result and the appended entries.
 * `actor` and `ts` are passed through to the journal entries by the caller (they are part of NewEntry).
 */
export function commitMemory<T>(
  dir: string, deps: MemoryDeps, actor: string, ts: string,
  build: (ctx: BuildContext) => MemoryPlan<T>,
): { result: T; appended: ChainEntry[] } {
  let result: T | undefined;
  let planned: MemoryPlan<T> | undefined;
  const out = appendUnderLock(dir, {
    fs: deps.fs,
    lockName: JOURNAL_LOCK,
    fileName: JOURNAL_FILE,
    plan: () => {
      const store = readStore(dir, deps.fs);
      requireHealthy(store);
      planned = build({ store, actor, ts });
      for (const w of planned.writes) guardEgress(w.text, w.rel);
      result = planned.result;
      return { entries: planned.entries };
    },
    beforeAppend: () => {
      for (const w of planned?.writes ?? []) applyWrite(deps.fs, dir, w);
    },
  });
  return { result: result as T, appended: out.appended };
}
