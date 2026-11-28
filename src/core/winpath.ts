/**
 * Windows and VDI path hygiene helpers (T56, UX design 06 section 1). Pure string functions: no file system, no environment, no platform
 * detection (callers pass the platform), so every rule is unit-tested on any OS with Windows-style strings.
 * What cannot be tested here (needs a real VDI) is listed in HANDOFF section 8.
 */

/** The project path budget: the absolute path of a project plus the longest evidence path stays below this (06 section 1). */
export const WIN_PATH_BUDGET = 240;
/** The longest relative evidence path NEXUS writes is 44 characters; 60 leaves room (06 section 1). */
export const EVIDENCE_REL_RESERVE = 60;
/** The classic Windows MAX_PATH. */
export const WIN_MAX_PATH = 260;

const RESERVED = /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i;

/** True for `\\server\share\x` and `//server/share/x`. A device path `\\?\C:\x` or `\\.\COM1` is NOT a share; `\\?\UNC\server\share` is. */
export function isUncPath(p: string): boolean {
  if (/^[\\/]{2}[?.][\\/]UNC[\\/]/i.test(p)) return true;
  if (/^[\\/]{2}[?.][\\/]/.test(p)) return false;
  return /^[\\/]{2}[^\\/]/.test(p);
}

/** Split a UNC path into server and share, or null. The names are only used for refusing; callers never print them. */
export function uncParts(p: string): { server: string; share: string | null } | null {
  if (!isUncPath(p)) return null;
  const m = /^[\\/]{2}(?:[?.][\\/]UNC[\\/])?([^\\/]+)(?:[\\/]+([^\\/]+))?/i.exec(p);
  return m ? { server: m[1], share: m[2] ?? null } : null;
}

/** `C:` upper-case, or null when the path has no drive letter. */
export function driveLetter(p: string): string | null {
  const m = /^(?:[\\/]{2}[?.][\\/])?([A-Za-z]):(?:[\\/]|$)/.exec(p);
  return m ? m[1].toUpperCase() + ':' : null;
}

/** Upper-case the drive letter (06: printed and stored upper-case). Other paths are returned unchanged. */
export function upperDrive(p: string): string {
  return /^[a-z]:/.test(p) ? p[0].toUpperCase() + p.slice(1) : p;
}

/** Forward slashes for any output that is JSON or a report (06 section 1). A UNC prefix `\\` becomes `//`. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

/** JSON-safe absolute path: forward slashes and an upper-case drive letter. */
export function toJsonPath(p: string): string {
  return upperDrive(toPosix(p));
}

/** The native form for human text on the given platform (win32: backslashes). */
export function toNative(p: string, platform: string): string {
  return platform === 'win32' ? p.replace(/\//g, '\\') : p;
}

/** Equality of two paths: case-insensitive and separator-insensitive on win32 only, exact elsewhere; a trailing separator is ignored. */
export function samePath(a: string, b: string, platform: string): boolean {
  const norm = (s: string): string => {
    let t = s;
    if (platform === 'win32') t = toPosix(t).toLowerCase();
    return t.length > 1 ? t.replace(/[\\/]+$/, '') : t;
  };
  return norm(a) === norm(b);
}

/** Length of the path in UTF-16 code units, which is what Windows counts. */
export function pathLength(p: string): number {
  return p.length;
}

export type PathLengthClass = 'ok' | 'long' | 'too-long';

/**
 * `ok`: the project path plus the evidence reserve fits the budget. `long` (a warning, NX-W305): it does not fit but the project
 * path itself is under the budget. `too-long` (a refusal, NX-E109): the project path alone is over the budget and long paths are not
 * enabled. With long paths enabled nothing is refused (the longest class is `long`).
 */
export function classifyProjectPathLength(absProjectPath: string, opts: { longPathsEnabled: boolean }): PathLengthClass {
  const n = pathLength(absProjectPath);
  if (n > WIN_PATH_BUDGET) return opts.longPathsEnabled ? 'long' : 'too-long';
  if (n + EVIDENCE_REL_RESERVE > WIN_PATH_BUDGET) return 'long';
  return 'ok';
}

/** True when a single path segment (with or without an extension) is a Windows reserved device name. */
export function isReservedName(segment: string): boolean {
  const base = segment.replace(/[. ]+$/, '').split('.')[0].trim();
  return RESERVED.test(base);
}

/** True when any segment of the path is a reserved device name. */
export function hasReservedSegment(p: string): boolean {
  return toPosix(p).split('/').some((s) => s.length > 0 && !/^[A-Za-z]:$/.test(s) && isReservedName(s));
}

/**
 * A folder name derived from a project folder name, safe on Windows (06 section 1, "names derived from the project"):
 * leading and trailing dots and spaces are trimmed, characters outside [A-Za-z0-9._-] become `_`, a reserved name gets a trailing `_`,
 * the length is capped at 64, and the result is never empty.
 */
export function safeFolderName(name: string): string {
  let s = name.replace(/^[. ]+|[. ]+$/g, '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+|\.+$/g, '');
  if (s.length > 64) s = s.slice(0, 64).replace(/[. ]+$/g, '');
  if (s.length === 0) s = '_';
  if (isReservedName(s)) s += '_';
  return s;
}

/** The last segment of a path in either separator style (the project folder name). A trailing separator is ignored. */
export function lastSegment(p: string): string {
  const parts = toPosix(p).replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] ?? '';
}

export interface WinPathFinding {
  code: 'NX-E108' | 'NX-E109' | 'NX-W305' | 'NX-W304';
  status: 'fail' | 'warn';
  detail: string;
}

/**
 * The path rules of doctor `project-path` (02 section 6) as one pure function. `drive` is the result of an optional probe for
 * the drive type of a mapped letter (`network` gives NX-W304); it is only known on win32 with probes on.
 */
export function winPathFindings(absProjectPath: string, opts: { platform: string; longPathsEnabled: boolean; driveKind?: 'local' | 'network' | 'unknown' }): WinPathFinding[] {
  const out: WinPathFinding[] = [];
  if (isUncPath(absProjectPath)) {
    out.push({ code: 'NX-E108', status: 'fail', detail: 'the project is on a network share (UNC path)' });
    return out;
  }
  if (opts.platform === 'win32' || driveLetter(absProjectPath) !== null) {
    const cls = classifyProjectPathLength(absProjectPath, { longPathsEnabled: opts.longPathsEnabled });
    const n = pathLength(absProjectPath);
    if (cls === 'too-long') out.push({ code: 'NX-E109', status: 'fail', detail: `the project path is ${n} characters long (limit ${WIN_PATH_BUDGET} while long paths are off)` });
    else if (cls === 'long') out.push({ code: 'NX-W305', status: 'warn', detail: `the project path is ${n} characters long; evidence paths may get too long (budget ${WIN_PATH_BUDGET})` });
  }
  if (opts.driveKind === 'network') out.push({ code: 'NX-W304', status: 'warn', detail: 'the project is on a mapped network drive' });
  return out;
}
