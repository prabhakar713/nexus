import { closeSync, constants, lstatSync, openSync, readFileSync } from 'node:fs';

/** What a path is, from lstat. A symbolic link is never followed to answer this. */
export type ConfigKind = 'file' | 'symlink' | 'other' | 'missing';

/** Text of a regular file, or why it was not read. `symlink` means the path itself is a link. */
export type ConfigRead =
  | { status: 'ok'; text: string }
  | { status: 'missing' }
  | { status: 'symlink' }
  | { status: 'too-large' }
  | { status: 'error' };

/** lstat only. A symbolic link is `symlink`, not the kind of whatever it points at. */
export function configKind(abs: string): ConfigKind {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return 'symlink';
    if (st.isFile()) return 'file';
    return 'other';
  } catch {
    return 'missing';
  }
}

/**
 * Read one configuration file (SEC-010). The path is lstat'd first. A symbolic link is not opened,
 * so a link inside the project cannot supply the bytes of a file outside it. Where the platform has
 * O_NOFOLLOW, the open uses it as well, so a swap between the check and the read still fails closed.
 */
export function readConfigText(abs: string, maxBytes?: number): ConfigRead {
  let st;
  try { st = lstatSync(abs); } catch { return { status: 'missing' }; }
  if (st.isSymbolicLink()) return { status: 'symlink' };
  if (!st.isFile()) return { status: 'error' };
  if (maxBytes !== undefined && st.size > maxBytes) return { status: 'too-large' };
  try {
    const noFollow = constants.O_NOFOLLOW;
    if (typeof noFollow === 'number') {
      const fd = openSync(abs, constants.O_RDONLY | noFollow);
      try { return { status: 'ok', text: readFileSync(fd, 'utf8') }; } finally { closeSync(fd); }
    }
    return { status: 'ok', text: readFileSync(abs, 'utf8') };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EMLINK') return { status: 'symlink' };
    return { status: 'error' };
  }
}
