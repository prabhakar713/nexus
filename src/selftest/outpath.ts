import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { SafeOutError, resolveOut } from '../core/safe-out.js';

/** The top of the git work tree that contains `file` (a `.git` folder or file in an ancestor), or null. Looks at the file system only; starts no program. */
export function gitWorkTreeOf(file: string): string | null {
  let dir = path.dirname(path.resolve(file));
  // resolve links of the deepest existing ancestor so a link into a work tree is seen
  while (!existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try { dir = realpathSync.native(dir); } catch { /* keep dir */ }
  for (;;) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Validates `--out` BEFORE any check runs (SPEC 6.2): not inside a git work tree, not an existing file, parent folder exists.
 * Returns the absolute path to write with the `wx` flag. Throws SafeOutError (the handler turns it into exit 2) and creates nothing.
 */
export function resolveSelftestOut(out: string, cwd?: string): string {
  const abs = path.resolve(cwd ?? process.cwd(), out);
  const tree = gitWorkTreeOf(abs);
  if (tree !== null) throw new SafeOutError('OUT_INSIDE_PROJECT', 'refusing --out inside a git work tree: the selftest document belongs in the evidence folder, outside every repository');
  return resolveOut(abs, { projectDirs: [], kind: 'file' });
}
