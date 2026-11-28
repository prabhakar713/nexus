import path from 'node:path';

/** True when child is parent or a path inside parent. Used to keep evidence out of the source tree. */
export function isInside(parent: string, child: string): boolean {
  const base = path.resolve(parent);
  const target = path.resolve(child);
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
