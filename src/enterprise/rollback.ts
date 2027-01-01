/**
 * Persistent Rollback Manifests & Selective/Full Rollback (Prompt 6 Section 3).
 *
 * Complements write-journal.ts (which handles in-flight crash recovery) by persisting
 * before/after SHA-256 hashes and original file snapshots outside the project directory
 * so completed or partial migrations can be rolled back in full or per-file without
 * overwriting post-migration developer edits.
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, openSync, closeSync, fsyncSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../core/git.js';
import { isInsideReal } from '../core/inside.js';
import { writeAtomic, writeOutputAtomic } from '../core/safe-write.js';

export interface RollbackFileEntry {
  rel: string;
  beforeSha256: string;
  afterSha256: string;
  /** Explicitly recorded intermediate migration states eligible for recovery. */
  intermediateSha256?: string[];
  snapshotFile: string;
}

export interface RollbackManifest {
  schema: 1;
  kind: 'nexus-rollback-manifest/1';
  migrationId: string;
  projectDir: string;
  createdAt: string;
  files: RollbackFileEntry[];
}

export interface RollbackResult {
  schema: 1;
  migrationId: string;
  dryRun: boolean;
  restored: string[];
  skippedDeveloperModified: string[];
  errors: Array<{ file: string; message: string }>;
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

const SAFE_MIGRATION_ID = /^[a-zA-Z0-9._-]+$/;

function assertSafeMigrationId(id: string): void {
  if (!id || !SAFE_MIGRATION_ID.test(id) || id === '.' || id === '..' || id.includes('..')) {
    throw new Error(`Invalid migrationId "${id}": must match ^[a-zA-Z0-9._-]+$ without path traversal.`);
  }
}

export function createRollbackManifest(
  migrationId: string,
  projectDir: string,
  changes: Array<{ rel: string; before: Buffer; after: Buffer; intermediate?: Buffer[] }>,
  outDir: string,
): { manifestPath: string; manifest: RollbackManifest } {
  assertSafeMigrationId(migrationId);
  const absProject = path.resolve(projectDir);
  const absOut = path.resolve(outDir);
  const snapDir = path.join(absOut, 'snapshots', migrationId);
  mkdirSync(absOut, { recursive: true, mode: 0o700 });
  if (!lstatSync(absOut).isDirectory() || !isInsideReal(absOut, snapDir)) throw new Error('Unsafe snapshot directory');
  mkdirSync(snapDir, { recursive: true, mode: 0o700 });
  if (!lstatSync(snapDir).isDirectory()) throw new Error('Unsafe snapshot directory');

  const entries: RollbackFileEntry[] = [];
  for (let i = 0; i < changes.length; i++) {
    const ch = changes[i]!;
    const rel = ch.rel.replace(/\\/g, '/');
    const snapshotFile = `${i}.bak`;
    const snapshotPath = path.join(snapDir, snapshotFile);
    // Never overwrite an existing recovery snapshot with different bytes.
    try {
      const fd = openSync(snapshotPath, 'wx', 0o600);
      try { writeFileSync(fd, ch.before); fsyncSync(fd); } finally { closeSync(fd); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!lstatSync(snapshotPath).isFile() || !readFileSync(snapshotPath).equals(ch.before)) {
        throw new Error('Existing rollback snapshot differs from original bytes');
      }
    }
    entries.push({
      rel,
      beforeSha256: sha256(ch.before),
      afterSha256: sha256(ch.after),
      ...(ch.intermediate?.length ? { intermediateSha256: [...new Set(ch.intermediate.map(sha256))] } : {}),
      snapshotFile,
    });
  }

  const manifest: RollbackManifest = {
    schema: 1,
    kind: 'nexus-rollback-manifest/1',
    migrationId,
    projectDir: absProject,
    createdAt: new Date().toISOString(),
    files: entries,
  };

  validateManifest(manifest);
  const manifestPath = path.join(absOut, `rollback-${migrationId}.json`);
  writeOutputAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { manifestPath, manifest };
}

/**
 * Where a completed write stores its manifest. A git repo uses its git directory,
 * so `git status` stays limited to the edited source files. A folder that is not a
 * repository gets a sibling directory, so the project tree itself is unchanged
 * apart from the edited files.
 */
export function rollbackStoreDir(projectDir: string): string {
  const root = path.resolve(projectDir);
  try {
    const raw = git(root, ['rev-parse', '--git-dir']).trim();
    if (raw) return path.join(path.resolve(root, raw), 'nexus-rollback');
  } catch { /* not a git repository */ }
  const parent = path.dirname(root);
  const tag = createHash('sha256').update(root).digest('hex').slice(0, 12);
  const outside = parent === root ? path.join(root, '..', `.nexus-rollback-${tag}`) : path.join(parent, `.nexus-rollback-${tag}`);
  return path.resolve(outside);
}

/** Persist the bytes from one successful write. The id is safe for the manifest path. */
export function saveWriteRollback(
  projectDir: string,
  changes: Array<{ rel: string; before: Buffer; after: Buffer }>,
): string {
  const id = `run-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  return createRollbackManifest(id, projectDir, changes, rollbackStoreDir(projectDir)).manifestPath;
}

function validateManifest(manifest: RollbackManifest): void {
  const hash = /^[a-f0-9]{64}$/;
  if (!manifest || manifest.schema !== 1 || manifest.kind !== 'nexus-rollback-manifest/1' ||
      typeof manifest.projectDir !== 'string' || !path.isAbsolute(manifest.projectDir) ||
      typeof manifest.migrationId !== 'string' || !Array.isArray(manifest.files)) {
    throw new Error('Invalid rollback manifest schema');
  }
  assertSafeMigrationId(manifest.migrationId);
  const targets = new Set<string>();
  const snapshots = new Set<string>();
  for (const entry of manifest.files) {
    if (!entry || typeof entry.rel !== 'string' || !entry.rel ||
        path.isAbsolute(entry.rel) || path.win32.isAbsolute(entry.rel) ||
        entry.rel.split(/[\\/]/).some(part => !part || part === '.' || part === '..') ||
        typeof entry.snapshotFile !== 'string' || !/^\d+\.bak$/.test(entry.snapshotFile) ||
        typeof entry.beforeSha256 !== 'string' || !hash.test(entry.beforeSha256) ||
        typeof entry.afterSha256 !== 'string' || !hash.test(entry.afterSha256) ||
        (entry.intermediateSha256 !== undefined && (!Array.isArray(entry.intermediateSha256) ||
          entry.intermediateSha256.some(value => typeof value !== 'string' || !hash.test(value))))) {
      throw new Error('Invalid rollback manifest file entry');
    }
    const target = path.resolve(manifest.projectDir, entry.rel.replace(/\\/g, '/'));
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    if (targets.has(key) || snapshots.has(entry.snapshotFile)) throw new Error('Duplicate rollback manifest entry');
    targets.add(key);
    snapshots.add(entry.snapshotFile);
  }
}

export function executeRollback(
  manifestPath: string,
  opts: { files?: string[]; dryRun?: boolean; force?: boolean; projectDir: string },
): RollbackResult {
  const absManifest = path.resolve(manifestPath);
  if (!lstatSync(absManifest).isFile()) throw new Error('Unsafe rollback manifest file');
  const manifest = JSON.parse(readFileSync(absManifest, 'utf8')) as RollbackManifest;
  validateManifest(manifest);
  const wanted = path.resolve(opts.projectDir);
  const claimed = path.resolve(manifest.projectDir);
  if (wanted !== claimed) {
    throw new Error('Refusing rollback: manifest projectDir does not match the project directory.');
  }
  const manifestDir = path.dirname(absManifest);
  const snapDir = path.join(manifestDir, 'snapshots', manifest.migrationId);
  if (!isInsideReal(manifestDir, snapDir)) throw new Error('Unsafe rollback snapshot directory');
  const filterSet = opts.files && opts.files.length > 0 ? new Set(opts.files.map((f) => f.replace(/\\/g, '/'))) : null;

  const restored: string[] = [];
  const skippedDeveloperModified: string[] = [];
  const errors: Array<{ file: string; message: string }> = [];

  for (const entry of manifest.files) {
    if (filterSet && !filterSet.has(entry.rel)) continue;

    const targetAbs = path.resolve(manifest.projectDir, entry.rel);
    if (!isInsideReal(manifest.projectDir, targetAbs)) {
      errors.push({ file: entry.rel, message: 'Refusing rollback path escaping projectDir' });
      continue;
    }

    const existed = existsSync(targetAbs);
    if (existed) {
      try {
        if (!lstatSync(targetAbs).isFile()) {
          errors.push({ file: entry.rel, message: 'Refusing rollback to a non-regular file' });
          continue;
        }
        const currentBytes = readFileSync(targetAbs);
        const currentHash = sha256(currentBytes);
        if (!opts.force && currentHash !== entry.afterSha256 && currentHash !== entry.beforeSha256 && !entry.intermediateSha256?.includes(currentHash)) {
          skippedDeveloperModified.push(entry.rel);
          continue;
        }
      } catch (e) {
        errors.push({ file: entry.rel, message: e instanceof Error ? e.message : String(e) });
        continue;
      }
    }

    const snapPath = path.resolve(snapDir, entry.snapshotFile);
    if (!isInsideReal(snapDir, snapPath)) {
      errors.push({ file: entry.rel, message: `Refusing snapshot path escaping snapshot dir: ${entry.snapshotFile}` });
      continue;
    }
    if (!existsSync(snapPath)) {
      errors.push({ file: entry.rel, message: `Missing snapshot file ${entry.snapshotFile}` });
      continue;
    }

    try {
      const snapshotStat = lstatSync(snapPath);
      if (!snapshotStat.isFile() || snapshotStat.isSymbolicLink()) {
        throw new Error('Snapshot must be a regular file');
      }
      const beforeBytes = readFileSync(snapPath);
      if (sha256(beforeBytes) !== entry.beforeSha256) {
        throw new Error(`Snapshot checksum mismatch for ${entry.snapshotFile}`);
      }

      if (!opts.dryRun) {
        if (existed) writeAtomic(targetAbs, beforeBytes);
        else writeOutputAtomic(targetAbs, beforeBytes);
      }
    } catch (error) {
      errors.push({ file: entry.rel, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    restored.push(entry.rel);
  }

  return {
    schema: 1,
    migrationId: manifest.migrationId,
    dryRun: Boolean(opts.dryRun),
    restored,
    skippedDeveloperModified,
    errors,
  };
}
