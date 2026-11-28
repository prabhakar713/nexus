import { chmodSync, lstatSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

let counter = 0;

/**
 * Write a file atomically: a temporary file in the same directory, then a rename. A reader never sees a half-written file,
 * and the file mode is kept. A symbolic link is refused (a rename would replace the link, not its target).
 */
export function writeAtomic(abs: string, data: Buffer | string): void {
  if (lstatSync(abs).isSymbolicLink()) throw new Error('refusing to write through a symbolic link');
  const mode = statSync(abs).mode & 0o7777;
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.nexus-${process.pid}-${counter++}.tmp`);
  try {
    writeFileSync(tmp, data);
    chmodSync(tmp, mode);
    renameSync(tmp, abs);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Put the original bytes back for every file written in this run. Returns the files that could not be restored. */
export function restoreAll(originals: Map<string, Buffer>): string[] {
  const failed: string[] = [];
  for (const [abs, bytes] of originals) {
    try { writeAtomic(abs, bytes); } catch { failed.push(abs); }
  }
  return failed;
}
