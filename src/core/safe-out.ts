import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isInside } from './inside.js';
import { hasReservedSegment, toPosix } from './winpath.js';

/**
 * Where a command may write its own output (T40, SPEC phase 3 sections 0.1 rule 3 and 0.3).
 * resolveOut returns the absolute path or throws SafeOutError; it NEVER writes or creates anything (the caller creates the parent when the command allows it).
 * Refusals (nothing is written by the caller, exit 2):
 *  - OUT_EMPTY            the path is empty or contains a NUL character
 *  - OUT_INSIDE_PROJECT   the target is inside one of the project directories (after resolving symbolic links of the parts that exist)
 *  - OUT_EXISTS           a file is already there and `overwrite` is not set (kind "file")
 *  - OUT_IS_DIRECTORY     kind "file" and the target is an existing directory
 *  - OUT_NOT_DIRECTORY    kind "dir" and the target is an existing file
 *  - OUT_SYMLINK          the target itself is a symbolic link
 *  - OUT_PARENT_MISSING   the parent directory does not exist and `allowMissingParent` is not set
 *  - OUT_PARENT_NOT_DIRECTORY  the parent exists but is not a directory
 *  - OUT_CONTAINS_PROJECT kind "dir" and a project directory is inside the target
 *  - OUT_SENSITIVE       a startup folder, a shell startup file, an SSH file, a reserved device name, or an alternate data stream
 * Messages name the path the operator typed; they carry no file contents.
 */
export type SafeOutCode =
  | 'OUT_EMPTY' | 'OUT_INSIDE_PROJECT' | 'OUT_EXISTS' | 'OUT_IS_DIRECTORY' | 'OUT_NOT_DIRECTORY' | 'OUT_SYMLINK'
  | 'OUT_PARENT_MISSING' | 'OUT_PARENT_NOT_DIRECTORY' | 'OUT_CONTAINS_PROJECT' | 'OUT_SENSITIVE';

export class SafeOutError extends Error {
  constructor(readonly code: SafeOutCode, message: string) {
    super(message);
    this.name = 'SafeOutError';
  }
}

export interface ResolveOutOptions {
  /** Every project (service) directory the output must stay out of. Missing directories are compared by their resolved path. */
  projectDirs: readonly string[];
  /** "file" (default) or "dir" (an evidence or memory directory; an existing directory is accepted, the caller checks whether it is empty). */
  kind?: 'file' | 'dir';
  /** Allow replacing an existing file (kind "file"). Default false. */
  overwrite?: boolean;
  /** Accept a parent directory that does not exist yet (the caller creates it). Default false. */
  allowMissingParent?: boolean;
  /** Base for a relative path (default process.cwd()). */
  cwd?: string;
}

/** realpath of the deepest existing ancestor plus the not-yet-existing rest. Resolves symbolic links and the case of existing parts. */
function resolveReal(abs: string): string {
  let current = abs;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync.native(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return abs;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

function insideEither(project: string, target: string): boolean {
  return isInside(project, target) || isInside(resolveReal(project), resolveReal(target));
}

/** Shell files that a login runs. Matched as a whole path segment, on every platform. */
const SHELL_STARTUP = new Set(['.bashrc', '.bash_profile', '.bash_login', '.profile', '.zshrc', '.zprofile', '.zshenv', '.zlogin', '.kshrc', '.cshrc', '.tcshrc']);

/**
 * Why this path must not be an output path, or null when it is an ordinary path (SEC-017).
 * The same rules apply on Windows and POSIX: a segment name, a reserved device, or a colon that is not a drive letter.
 * A leading `~` is just another segment here; `~/Library/LaunchAgents` still contains `LaunchAgents`.
 */
export function sensitiveOutputReason(p: string): string | null {
  const posix = toPosix(p);
  const withoutDrive = posix.replace(/^\/\/[?.]\//, '').replace(/^[A-Za-z]:/, '');
  if (withoutDrive.includes(':')) return 'an alternate data stream';
  if (hasReservedSegment(posix)) return 'a reserved device name';
  const parts = posix.split('/').filter((s) => s.length > 0).map((s) => s.toLowerCase());
  if (parts.some((s) => s === 'launchagents' || s === 'launchdaemons')) return 'a startup folder';
  if (parts.join('/').includes('start menu/programs/startup')) return 'a startup folder';
  if (parts.some((s) => SHELL_STARTUP.has(s))) return 'a shell startup file';
  if (parts.some((s) => s === '.ssh' || s === 'authorized_keys' || s === 'authorized_keys2')) return 'an SSH file';
  return null;
}

export function resolveOut(out: string, opts: ResolveOutOptions): string {
  if (typeof out !== 'string' || out.trim() === '' || out.includes('\0')) throw new SafeOutError('OUT_EMPTY', 'the output path is empty or invalid');
  const kind = opts.kind ?? 'file';
  const abs = path.resolve(opts.cwd ?? process.cwd(), out);
  const sensitive = sensitiveOutputReason(out) ?? sensitiveOutputReason(abs);
  if (sensitive !== null) throw new SafeOutError('OUT_SENSITIVE', `the output path ${abs} is refused because it is ${sensitive}`);
  for (const p of opts.projectDirs) {
    if (insideEither(p, abs)) throw new SafeOutError('OUT_INSIDE_PROJECT', `the output path ${abs} is inside the project directory ${path.resolve(p)}; choose a folder outside every project`);
    if (kind === 'dir' && (isInside(abs, p) || isInside(resolveReal(abs), resolveReal(p)))) {
      throw new SafeOutError('OUT_CONTAINS_PROJECT', `the output directory ${abs} contains the project directory ${path.resolve(p)}; choose a folder outside every project`);
    }
  }
  let st: ReturnType<typeof lstatSync> | null = null;
  try { st = lstatSync(abs); } catch { st = null; }
  if (st !== null) {
    if (st.isSymbolicLink()) throw new SafeOutError('OUT_SYMLINK', `the output path ${abs} is a symbolic link`);
    if (kind === 'file') {
      if (st.isDirectory()) throw new SafeOutError('OUT_IS_DIRECTORY', `the output path ${abs} is a directory; give a file name`);
      if (opts.overwrite !== true) throw new SafeOutError('OUT_EXISTS', `the output file ${abs} already exists; nothing was overwritten`);
    } else if (!st.isDirectory()) {
      throw new SafeOutError('OUT_NOT_DIRECTORY', `the output path ${abs} exists and is not a directory`);
    }
    return abs;
  }
  const parent = path.dirname(abs);
  if (!existsSync(parent)) {
    if (opts.allowMissingParent !== true) throw new SafeOutError('OUT_PARENT_MISSING', `the folder ${parent} does not exist`);
  } else if (!lstatSync(parent).isDirectory() && !lstatSync(realpathSync.native(parent)).isDirectory()) {
    throw new SafeOutError('OUT_PARENT_NOT_DIRECTORY', `${parent} is not a directory`);
  }
  return abs;
}
