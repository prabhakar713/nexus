import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** True when child is parent or a path inside parent. Used to keep evidence out of the source tree. */
export function isInside(parent: string, child: string): boolean {
  const base = path.resolve(parent);
  const target = path.resolve(child);
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveRealAncestor(target: string): string {
  let cur = path.resolve(target);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  const realBase = existsSync(cur) ? realpathSync(cur) : cur;
  return tail.length > 0 ? path.join(realBase, ...tail) : realBase;
}

/**
 * Symlink-aware containment check: resolves existing ancestor symlinks via realpathSync
 * so a symlinked directory inside `parent` pointing outside `parent` cannot bypass containment.
 */
export function isInsideReal(parent: string, child: string): boolean {
  const base = resolveRealAncestor(parent);
  const target = resolveRealAncestor(child);
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
