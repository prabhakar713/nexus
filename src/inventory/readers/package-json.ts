import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { locateJsonPaths, type LocatedKey } from '../../core/json-locate.js';
import { readSourceFile } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import { InventoryError, type RawItem } from '../types.js';

/**
 * package.json reader (T41, SPEC phase 3 section 1.4 `entry-point` and 1.9). Reads ONLY `package.json` (through readSourceFile: symbolic link, size and UTF-8 rules apply,
 * a byte-order mark is accepted) and `lstat`s the entry targets; never opens a target. Items: `main`, `module`, `bin`, `exports` (every string leaf, nested conditions followed,
 * `types` skipped), and the scripts `start` and `start:*` whose command is `node|nodemon|ts-node|tsx [flags] <relative file> [...]`. The script text is never output, only the target path.
 */
export interface PackageInfo {
  present: boolean;
  name: string | null;
  nodeDeclared: string | null;
  moduleType: 'module' | 'commonjs';
  /** `main`, `exports`, `module` or `types` is present (SPEC 1.3 service.kind). */
  libraryFields: boolean;
  workspaces: boolean;
  items: RawItem<'entry-point'>[];
  /** Existing files named by main, module, bin and exports (the source hint when the build output is missing), sorted, relative: the roots of the public-export reader. */
  exportTargets: string[];
}

const EMPTY: PackageInfo = { present: false, name: null, nodeDeclared: null, moduleType: 'commonjs', libraryFields: false, workspaces: false, items: [], exportTargets: [] };

const RESOLVE_SUFFIXES = ['', '.js', '.json', '.node', '/index.js', '/index.json'];
const SCRIPT_RUNNERS = new Set(['node', 'nodemon', 'ts-node', 'tsx']);
/** Runner flags that take the next token as their value (so the value is not mistaken for the file). */
const VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--watch-path', '--conditions', '-C', '--tsconfig']);
const INLINE_CODE_FLAGS = new Set(['-e', '--eval', '-p', '--print']);

function isFile(abs: string): boolean {
  try { const st = lstatSync(abs); return st.isFile() || st.isSymbolicLink(); } catch { return false; }
}

/** A project-relative "/" path for a package.json target string, or null for absolute paths and paths that leave the project. */
export function normaliseTarget(value: string): string | null {
  let v = value.replace(/\\/g, '/');
  if (v === '' || v.startsWith('/') || /^[A-Za-z]:/.test(v) || v.includes('\0')) return null;
  const n = path.posix.normalize(v);
  if (n === '.' || n === '..' || n.startsWith('../')) return null;
  v = n.replace(/^\.\//, '');
  return v;
}

/** The existing file a main-like target resolves to (Node's extension and index rules), relative; undefined when none exists. */
function resolveFile(root: string, rel: string, extensions: boolean): string | undefined {
  for (const suffix of extensions ? RESOLVE_SUFFIXES : ['']) {
    const candidate = rel + suffix;
    if (isFile(path.join(root, candidate))) return candidate;
  }
  return undefined;
}

function sourceHintFor(root: string, rel: string): string | undefined {
  const m = /^dist\/(.+)\.(c|m)?js$/.exec(rel);
  if (m === null) return undefined;
  const ext = m[2] === 'c' ? '.cts' : m[2] === 'm' ? '.mts' : '.ts';
  const hint = `src/${m[1]}${ext}`;
  return isFile(path.join(root, hint)) ? hint : undefined;
}

/** `node dist/main.js` -> `dist/main.js`; null for anything else (including `nest start`, `npm run x`, `pm2 start`, env prefixes, shell chains before the file). */
export function scriptTarget(command: string): string | null {
  const tokens = command.trim().split(/\s+/);
  if (tokens.length < 2 || !SCRIPT_RUNNERS.has(tokens[0]!)) return null;
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/["'`$;|&<>(){}]/.test(t.replace(/^(?:--?[A-Za-z0-9=_.:-]+)$/, ''))) return null;
    if (t.startsWith('-')) {
      if (INLINE_CODE_FLAGS.has(t)) return null;
      if (VALUE_FLAGS.has(t)) i++;
      continue;
    }
    if (!/^[A-Za-z0-9_@+./-]+$/.test(t) || t === '.' || t.endsWith('/')) return null;
    return normaliseTarget(t);
  }
  return null;
}

export function readPackageJson(root: string): PackageInfo {
  const file = path.join(root, 'package.json');
  if (!existsSync(file)) return { ...EMPTY };
  const read = readSourceFile(file);
  if (read.status === 'skipped') throw new InventoryError(`package.json cannot be read (${read.reason})`);
  let parsed: unknown;
  try { parsed = JSON.parse(read.text); } catch { throw new InventoryError('package.json is not valid JSON'); }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new InventoryError('package.json is not valid JSON');
  const pkg = parsed as Record<string, unknown>;
  let located: LocatedKey[] = [];
  try { located = locateJsonPaths(read.text); } catch { located = []; }
  const lines = new Map<string, number>();
  for (const k of located) lines.set(k.segments.join('\u0000'), k.line);
  const lineOf = (...segments: string[]): number => lines.get(segments.join('\u0000')) ?? 1;

  const items: RawItem<'entry-point'>[] = [];
  const targets = new Set<string>();
  const name = typeof pkg.name === 'string' ? pkg.name : null;

  /** One entry-point item for a declared target string. */
  const entry = (entryKind: 'main' | 'module' | 'bin' | 'exports', itemName: string | null, value: string, line: number, extensions: boolean): void => {
    const rel = normaliseTarget(value);
    if (rel === null) {
      items.push(makeItem('entry-point', entryKind, 'package.json', line, { entryKind, name: itemName, target: null, exists: null }, { confidence: 'REVIEW', reason: 'target-missing' }));
      return;
    }
    if (rel.includes('*')) {
      items.push(makeItem('entry-point', entryKind, 'package.json', line, { entryKind, name: itemName, target: rel, exists: null }));
      return;
    }
    const found = resolveFile(root, rel, extensions);
    if (found !== undefined) {
      items.push(makeItem('entry-point', entryKind, 'package.json', line, { entryKind, name: itemName, target: rel, exists: true }));
      targets.add(sourceHintFor(root, found) ?? found);
      return;
    }
    const hint = sourceHintFor(root, rel);
    if (hint !== undefined) targets.add(hint);
    items.push(makeItem('entry-point', entryKind, 'package.json', line, { entryKind, name: itemName, target: rel, exists: false, sourceHint: hint ?? null }, { confidence: 'REVIEW', reason: 'target-missing' }));
  };

  if (typeof pkg.main === 'string') entry('main', null, pkg.main, lineOf('main'), true);
  if (typeof pkg.module === 'string') entry('module', null, pkg.module, lineOf('module'), true);
  if (typeof pkg.bin === 'string') entry('bin', (name ?? '').replace(/^@[^/]+\//, '') || null, pkg.bin, lineOf('bin'), false);
  else if (pkg.bin !== null && typeof pkg.bin === 'object' && !Array.isArray(pkg.bin)) {
    for (const [binName, v] of Object.entries(pkg.bin as Record<string, unknown>)) if (typeof v === 'string') entry('bin', binName, v, lineOf('bin', binName), false);
  }

  // exports: a string, a conditions object (sugar for "."), or a subpath map. Every string leaf is an item (name, target), distinct per (name, target).
  const seen = new Set<string>();
  const walkExports = (value: unknown, subpath: string, segments: string[], depth: number): void => {
    if (typeof value === 'string') {
      const key = subpath + '\u0000' + value;
      if (seen.has(key)) return;
      seen.add(key);
      entry('exports', subpath, value, lineOf(...segments), false);
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => walkExports(v, subpath, [...segments, String(i)], depth + 1));
    } else if (value !== null && typeof value === 'object' && depth < 6) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (k !== 'types') walkExports(v, subpath, [...segments, k], depth + 1);
    }
  };
  const ex = pkg.exports;
  if (typeof ex === 'string' || Array.isArray(ex)) walkExports(ex, '.', ['exports'], 0);
  else if (ex !== null && typeof ex === 'object') {
    const obj = ex as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length > 0 && keys.every((k) => k.startsWith('.'))) for (const k of keys) walkExports(obj[k], k, ['exports', k], 0);
    else walkExports(obj, '.', ['exports'], 0);
  }

  // scripts: start and start:*
  const scripts = pkg.scripts !== null && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? (pkg.scripts as Record<string, unknown>) : {};
  for (const scriptName of Object.keys(scripts).sort()) {
    if (scriptName !== 'start' && !scriptName.startsWith('start:')) continue;
    const command = scripts[scriptName];
    if (typeof command !== 'string') continue;
    const line = lineOf('scripts', scriptName);
    const target = scriptTarget(command);
    if (target === null) {
      items.push(makeItem('entry-point', 'script', 'package.json', line, { entryKind: 'script', name: scriptName, target: null, exists: null }, { confidence: 'REVIEW', reason: 'script-not-understood' }));
      continue;
    }
    const found = resolveFile(root, target, true);
    if (found !== undefined) {
      items.push(makeItem('entry-point', 'script', 'package.json', line, { entryKind: 'script', name: scriptName, target, exists: true }));
    } else {
      const hint = sourceHintFor(root, target);
      items.push(makeItem('entry-point', 'script', 'package.json', line, { entryKind: 'script', name: scriptName, target, exists: false, sourceHint: hint ?? null }, { confidence: 'REVIEW', reason: 'target-missing' }));
    }
  }

  const engines = pkg.engines !== null && typeof pkg.engines === 'object' && !Array.isArray(pkg.engines) ? (pkg.engines as Record<string, unknown>) : {};
  return {
    present: true,
    name,
    nodeDeclared: typeof engines.node === 'string' ? engines.node : null,
    moduleType: pkg.type === 'module' ? 'module' : 'commonjs',
    libraryFields: ['main', 'exports', 'module', 'types'].some((k) => k in pkg),
    workspaces: pkg.workspaces !== undefined,
    items,
    exportTargets: [...targets].sort(),
  };
}
