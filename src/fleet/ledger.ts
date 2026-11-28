import path from 'node:path';
import { appendEntry, ChainError, verifyChain, type ChainEntry, type ChainHead, type NewEntry, type VerifyResult } from '../core/hashchain.js';
import { Refusal } from './refusal.js';
import { errorCode, withRetry, type FsPort } from './ports.js';

/**
 * Reading and appending the fleet ledger `ledger.jsonl` (T44, SPEC 4.3) and, through the same lock and retry code, the memory journal (T45).
 *
 * Append protocol (one writer at a time):
 *   1. create `<name>.lock` with the `wx` flag (an existing lock: LEDGER_LOCKED, nothing written, the lock is NEVER removed automatically;
 *      a lock older than 10 minutes is only reported as stale);
 *   2. read the file and verify the whole chain (a broken chain refuses with its code); the caller's `build` callback runs INSIDE the lock on that verified state;
 *   3. appendEntry (CLOCK_BEHIND, LEDGER_FORBIDDEN_CONTENT refuse), then appendFileSync with the retry of ports.ts (EBUSY/EPERM/EACCES: 3 retries, 200 ms);
 *   4. re-read the file and check that it ends with exactly the line(s) written (else LEDGER_WRITE_FAILED);
 *   5. remove the lock in `finally`.
 */

export const LEDGER_FILE = 'ledger.jsonl';
export const LEDGER_LOCK = 'ledger.lock';
export const FLEET_FILE = 'fleet.json';
export const STALE_LOCK_MS = 10 * 60 * 1000;

export interface LoadedChain {
  text: string;
  verify: VerifyResult;
}

/** Reads a hash-chained file. A missing file is LEDGER_EMPTY (the operator has to run init). Returns the verification, never throws on a broken chain. */
export function loadChain(file: string, fs: FsPort, opts: { anchor?: string; missing?: 'refuse' | 'empty' } = {}): LoadedChain {
  let text: string;
  try {
    text = fs.readFileSync(file).toString('utf8');
  } catch (e) {
    if (errorCode(e) === 'ENOENT') {
      if (opts.missing === 'empty') return { text: '', verify: verifyChain('', opts.anchor !== undefined ? { anchor: opts.anchor } : {}) };
      throw new Refusal('LEDGER_EMPTY', `${path.basename(file)} does not exist`);
    }
    throw new Refusal('LEDGER_FORMAT', `${path.basename(file)} cannot be read`);
  }
  return { text, verify: verifyChain(text, opts.anchor !== undefined ? { anchor: opts.anchor } : {}) };
}

/** The first chain problem as a refusal (so a command never derives state from a broken chain). */
export function requireValidChain(loaded: LoadedChain, file: string): void {
  if (loaded.verify.ok) return;
  const p = loaded.verify.problems[0];
  const name = path.basename(file);
  throw new Refusal(p?.code ?? 'CHAIN_BROKEN', p ? `${name}: ${p.detail}` : `${name} is not a valid chain`, p ? { seq: p.seq, line: p.line } : {});
}

export interface AppendPlan {
  /** The entries to append in order (one or two). Each is built from the previous one's head. */
  entries: NewEntry[];
}

export interface AppendOutcome {
  appended: ChainEntry[];
  head: ChainHead;
}

export interface AppendOptions {
  fs: FsPort;
  /** Name of the lock file inside the directory (default ledger.lock). */
  lockName?: string;
  /** Name of the chained file (default ledger.jsonl). */
  fileName?: string;
  /** Called inside the lock with the verified chain; returns the entries to append (it may throw a Refusal: nothing is written). */
  plan: (loaded: LoadedChain) => AppendPlan;
  /** Called inside the lock after the chain is verified and BEFORE the append, for side effects that must precede the journal line (memory file replacement). */
  beforeAppend?: () => void;
  /** Allow an empty/missing file (genesis). Default false. */
  allowGenesis?: boolean;
}

/** Appends under the lock; see the module comment. */
export function appendUnderLock(dir: string, opts: AppendOptions): AppendOutcome {
  const { fs } = opts;
  const lock = path.join(dir, opts.lockName ?? LEDGER_LOCK);
  const file = path.join(dir, opts.fileName ?? LEDGER_FILE);
  const label = opts.fileName ?? LEDGER_FILE;
  try {
    fs.writeFileSync(lock, `nexus ${process.pid}\n`, 'wx');
  } catch (e) {
    const code = errorCode(e);
    if (code === 'EEXIST') {
      let stale = false;
      try { stale = Date.now() - fs.statSync(lock).mtimeMs > STALE_LOCK_MS; } catch { /* lock vanished: still refuse this run */ }
      throw new Refusal('LEDGER_LOCKED', stale
        ? `${path.basename(lock)} exists and is older than 10 minutes: check that no NEXUS command is running, then remove it by hand`
        : `${path.basename(lock)} exists: another NEXUS command is writing; retry later`, { stale });
    }
    throw new Refusal('LEDGER_WRITE_FAILED', `${path.basename(lock)} cannot be created`);
  }
  try {
    const loaded = loadChain(file, fs, { missing: opts.allowGenesis === true ? 'empty' : 'refuse' });
    if (!(opts.allowGenesis === true && loaded.text === '')) requireValidChain(loaded, file);
    const plan = opts.plan(loaded);
    let head: ChainHead | null = loaded.verify.headEntry;
    const built: Array<{ entry: ChainEntry; line: string }> = [];
    try {
      for (const input of plan.entries) {
        const b = appendEntry(head, input);
        built.push(b);
        head = { seq: b.entry.seq, hash: b.entry.hash, ts: b.entry.ts };
      }
    } catch (e) {
      if (e instanceof ChainError) throw new Refusal(e.code, e.code === 'CLOCK_BEHIND' ? 'the time is earlier than the last entry of the ledger (check the clock or --now)' : e.message, e.field !== undefined ? { field: e.field } : {});
      throw e;
    }
    opts.beforeAppend?.();
    const before = loaded.text;
    const lines = (before !== '' && !before.endsWith('\n') ? '\n' : '') + built.map((b) => b.line).join('');
    try {
      withRetry(fs, () => fs.appendFileSync(file, lines), () => {
        try { return fs.readFileSync(file).toString('utf8') === before + lines; } catch { return false; }
      });
    } catch {
      throw new Refusal('LEDGER_WRITE_FAILED', `${label} could not be written (file locked by another program?); nothing was confirmed: run verify before retrying`);
    }
    let after: string;
    try { after = fs.readFileSync(file).toString('utf8'); } catch { after = ''; }
    if (!after.endsWith(lines) || after.length !== before.length + lines.length) {
      throw new Refusal('LEDGER_WRITE_FAILED', `${label} was written but the post-append check failed: run verify`);
    }
    const last = built[built.length - 1]!;
    return { appended: built.map((b) => b.entry), head: { seq: last.entry.seq, hash: last.entry.hash, ts: last.entry.ts } };
  } finally {
    try { withRetry(fs, () => fs.unlinkSync(lock)); } catch { /* the lock stays; the next run reports LEDGER_LOCKED with the stale hint */ }
  }
}
