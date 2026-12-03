/**
 * Exclusive lock file (audit item 9). `open` with `wx` creates the lock or fails.
 * A lock older than `staleMs` is removed, so a crashed process does not block the next run.
 * A symbolic link is refused. The lock is removed when `fn` returns or throws.
 */
import { closeSync, lstatSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';

export interface ExclusiveLockOptions {
  timeoutMs?: number;
  staleMs?: number;
}

function waitMs(ms: number): void {
  const slot = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(slot, 0, 0, ms);
}

export function withExclusiveLock<T>(lockPath: string, fn: () => T, opts: ExclusiveLockOptions = {}): T {
  const abs = path.resolve(lockPath);
  const timeoutMs = opts.timeoutMs ?? 2_000;
  const staleMs = opts.staleMs ?? 15_000;
  mkdirSync(path.dirname(abs), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(abs, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let stale = false;
      try {
        const st = lstatSync(abs);
        if (st.isSymbolicLink()) throw new Error('refusing to write through a symbolic link');
        stale = Date.now() - st.mtimeMs > staleMs;
      } catch (statErr) {
        if ((statErr as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw statErr;
      }
      if (stale) {
        try { unlinkSync(abs); } catch (unlinkErr) {
          if ((unlinkErr as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkErr;
        }
        continue;
      }
      if (Date.now() > deadline) throw new Error('Could not acquire file lock.');
      waitMs(20);
    }
  }
  try {
    writeSync(fd, String(process.pid));
    return fn();
  } finally {
    closeSync(fd);
    try { unlinkSync(abs); } catch { /* the next caller creates a new lock */ }
  }
}
