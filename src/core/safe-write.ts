import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

/** Create a temp file with `wx`, write every byte, and fsync before the caller renames it into place. */
function writeExclusive(tmp: string, bytes: Buffer): void {
  const fd = openSync(tmp, 'wx');
  try {
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw e;
  }
  closeSync(fd);
}

/**
 * Write a file atomically: a temporary file in the same directory, then a rename. A reader never sees a half-written file,
 * and the file mode is kept. A symbolic link at the target is refused (a rename would replace the link, not its target).
 * The temporary name is random and is opened with `wx`, so a pre-created temporary symlink is not followed and cannot
 * point the write at another file (SEC-009).
 */
export function writeAtomic(abs: string, data: Buffer | string): void {
  if (lstatSync(abs).isSymbolicLink()) throw new Error('refusing to write through a symbolic link');
  const mode = statSync(abs).mode & 0o7777;
  if ((mode & 0o200) === 0) throw new Error(`refusing to overwrite read-only file: ${abs}`);
  const bytes = typeof data === 'string' ? Buffer.from(data) : data;
  let last: unknown = new Error();
  for (let attempt = 0; attempt < 8; attempt++) {
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.nexus-${process.pid}-${randomBytes(8).toString('hex')}.tmp`);
    let created = false;
    try {
      writeExclusive(tmp, bytes);
      created = true;
      chmodSync(tmp, mode);
      renameSync(tmp, abs);
      return;
    } catch (e) {
      if (created) rmSync(tmp, { force: true });
      last = e;
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
  }
  throw last;
}

/** Write an output file atomically (creating or replacing), refusing symlinks. */
export function writeOutputAtomic(abs: string, data: Buffer | string): void {
  mkdirSync(path.dirname(abs), { recursive: true });
  let mode = 0o644;
  try {
    if (lstatSync(abs).isSymbolicLink()) throw new Error('refusing to write through a symbolic link');
    mode = statSync(abs).mode & 0o7777;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const bytes = typeof data === 'string' ? Buffer.from(data) : data;
  let last: unknown = new Error();
  for (let attempt = 0; attempt < 8; attempt++) {
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.nexus-${process.pid}-${randomBytes(8).toString('hex')}.tmp`);
    let created = false;
    try {
      writeExclusive(tmp, bytes);
      created = true;
      chmodSync(tmp, mode);
      renameSync(tmp, abs);
      return;
    } catch (e) {
      if (created) rmSync(tmp, { force: true });
      last = e;
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
  }
  throw last;
}

/** Put the original bytes back for every file written in this run. Returns the files that could not be restored. */
export function restoreAll(originals: Map<string, Buffer>): string[] {
  const failed: string[] = [];
  for (const [abs, bytes] of originals) {
    try { writeAtomic(abs, bytes); } catch { failed.push(abs); }
  }
  return failed;
}
