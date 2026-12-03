/**
 * A record of the bytes NEXUS is about to replace, written before the first rename (M026).
 * The record lives in the git directory, so it is not part of the working tree.
 * If the process is killed after a rename, the next run or apply puts every file back
 * and removes temporary files it can prove are regular files. A symbolic link is left in place and named.
 */
import { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from './git.js';
import { isInsideReal } from './inside.js';
import { NexusRefusal } from './error-catalogue.js';
import { writeAtomic, writeOutputAtomic } from './safe-write.js';

const TEMP_NAME = /^\..+\.nexus-\d+-[0-9a-f]{16}\.tmp$/;

export interface JournalFile {
  abs: string;
  rel: string;
  before: Buffer;
}

export interface Recovery {
  restored: string[];
  tempsRemoved: string[];
  left: string[];
}

interface ManifestFile {
  abs: string;
  rel: string;
  before: string;
}

function journalDir(root: string): string {
  try {
    const raw = git(root, ['rev-parse', '--git-dir']).trim();
    return path.join(path.resolve(root, raw), 'nexus-recovery');
  } catch {
    return path.join(root, '.nexus-recovery');
  }
}

function logPath(root: string): string {
  return path.join(path.dirname(journalDir(root)), 'nexus-recovery.log');
}

function fsyncBestEffort(filePath: string): void {
  const fd = openSync(filePath, 'r');
  try {
    fsyncSync(fd);
  } catch (e) {
    if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
  } finally {
    closeSync(fd);
  }
}

/** Write the before-image. `open.json` is last, so a kill during this function does not look like a finished record. */
export function beginJournal(root: string, files: JournalFile[]): void {
  const dir = journalDir(root);
  const openPath = path.join(dir, 'open.json');
  if (existsSync(openPath)) throw new NexusRefusal('NX-E606');
  mkdirSync(path.join(dir, 'before'), { recursive: true });
  const listed: ManifestFile[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    const abs = path.resolve(f.abs);
    if (!isInsideReal(root, abs) || abs === path.resolve(root)) throw new NexusRefusal('NX-E606');
    const name = String(i);
    const beforePath = path.join(dir, 'before', name);
    writeFileSync(beforePath, f.before);
    fsyncBestEffort(beforePath);
    listed.push({ abs, rel: f.rel.replace(/\\/g, '/'), before: name });
  }
  writeOutputAtomic(openPath, JSON.stringify({ schema: 'nexus.recovery/1', root: path.resolve(root), files: listed }));
  fsyncBestEffort(openPath);
}

/** Remove the record after a finished write or a completed restore. The log line is kept. */
export function finishJournal(root: string): void {
  rmSync(journalDir(root), { recursive: true, force: true });
}

function restoreBytes(abs: string, bytes: Buffer): void {
  let linked = false;
  try { linked = lstatSync(abs).isSymbolicLink(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      writeFileSync(abs, bytes, { flag: 'wx' });
      return;
    }
    throw e;
  }
  if (linked) throw new NexusRefusal('NX-E601');
  writeAtomic(abs, bytes);
}

function sweepTemps(root: string, absPaths: string[]): { tempsRemoved: string[]; left: string[] } {
  const tempsRemoved: string[] = [];
  const left: string[] = [];
  const dirs = [...new Set(absPaths.map((p) => path.dirname(p)))].filter((d) => isInsideReal(root, d));
  for (const dir of dirs) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!TEMP_NAME.test(name)) continue;
      const abs = path.join(dir, name);
      let st;
      try { st = lstatSync(abs); } catch { continue; }
      if (st.isSymbolicLink()) { left.push(name); continue; }
      if (!st.isFile()) { left.push(name); continue; }
      rmSync(abs);
      tempsRemoved.push(name);
    }
  }
  return { tempsRemoved, left };
}

function appendLog(root: string, event: string, extra: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...extra }) + '\n';
  appendFileSync(logPath(root), line);
}

/**
 * If a previous write was killed after `open.json` was saved, put every listed file back.
 * Returns null when there is no record. A record that is not valid JSON is left on disk.
 */
export function recoverJournal(root: string): Recovery | null {
  const dir = journalDir(root);
  const openPath = path.join(dir, 'open.json');
  if (!existsSync(openPath)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    return null;
  }
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(openPath, 'utf8')); } catch {
    return { restored: [], tempsRemoved: [], left: ['open.json'] };
  }
  const manifest = parsed as { schema?: unknown; root?: unknown; files?: unknown };
  if (manifest.schema !== 'nexus.recovery/1' || manifest.root !== path.resolve(root) || !Array.isArray(manifest.files)) {
    return { restored: [], tempsRemoved: [], left: ['open.json'] };
  }
  const files = manifest.files as ManifestFile[];
  const restored: string[] = [];
  try {
    for (const f of files) {
      if (typeof f.abs !== 'string' || typeof f.rel !== 'string' || typeof f.before !== 'string' || !/^\d+$/.test(f.before)) throw new NexusRefusal('NX-E606');
      const abs = path.resolve(f.abs);
      if (!isInsideReal(root, abs) || abs === path.resolve(root)) throw new NexusRefusal('NX-E606');
      const before = readFileSync(path.join(dir, 'before', f.before));
      restoreBytes(abs, before);
      restored.push(f.rel);
    }
  } catch (e) {
    appendLog(root, 'restore-failed', { files: restored.length });
    if (e instanceof NexusRefusal) throw e;
    throw new NexusRefusal('NX-E606');
  }
  const swept = sweepTemps(root, files.map((f) => path.resolve(f.abs)));
  appendLog(root, 'recovered', { files: restored, tempsRemoved: swept.tempsRemoved.length, tempsLeft: swept.left.length });
  finishJournal(root);
  return { restored, tempsRemoved: swept.tempsRemoved, left: swept.left };
}
