/**
 * Persistent Rollback Manifests & Selective/Full Rollback (Prompt 6 Section 3).
 *
 * Complements write-journal.ts (which handles in-flight crash recovery) by persisting
 * before/after SHA-256 hashes and original file snapshots outside the project directory
 * so completed or partial migrations can be rolled back in full or per-file without
 * overwriting post-migration developer edits.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isInsideReal } from '../core/inside.js';
import { writeAtomic, writeOutputAtomic } from '../core/safe-write.js';

export interface RollbackFileEntry {
  rel: string;
  beforeSha256: string;
  afterSha256: string;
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

export function createRollbackManifest(
  migrationId: string,
  projectDir: string,
  changes: Array<{ rel: string; before: Buffer; after: Buffer }>,
  outDir: string,
): { manifestPath: string; manifest: RollbackManifest } {
  const absProject = path.resolve(projectDir);
  const absOut = path.resolve(outDir);
  const snapDir = path.join(absOut, 'snapshots', migrationId);
  mkdirSync(snapDir, { recursive: true });

  const entries: RollbackFileEntry[] = [];
  for (let i = 0; i < changes.length; i++) {
    const ch = changes[i]!;
    const rel = ch.rel.replace(/\\/g, '/');
    const snapshotFile = `${i}.bak`;
    writeFileSync(path.join(snapDir, snapshotFile), ch.before);
    entries.push({
      rel,
      beforeSha256: sha256(ch.before),
      afterSha256: sha256(ch.after),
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

  const manifestPath = path.join(absOut, `rollback-${migrationId}.json`);
  writeOutputAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { manifestPath, manifest };
}

export function executeRollback(
  manifestPath: string,
  opts: { files?: string[]; dryRun?: boolean; force?: boolean } = {},
): RollbackResult {
  const absManifest = path.resolve(manifestPath);
  const manifest = JSON.parse(readFileSync(absManifest, 'utf8')) as RollbackManifest;
  const manifestDir = path.dirname(absManifest);
  const snapDir = path.join(manifestDir, 'snapshots', manifest.migrationId);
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
        if (lstatSync(targetAbs).isSymbolicLink()) {
          errors.push({ file: entry.rel, message: 'Refusing to write through symbolic link' });
          continue;
        }
        const currentBytes = readFileSync(targetAbs);
        const currentHash = sha256(currentBytes);
        if (!opts.force && currentHash !== entry.afterSha256 && currentHash !== entry.beforeSha256) {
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

    const beforeBytes = readFileSync(snapPath);
    if (sha256(beforeBytes) !== entry.beforeSha256) {
      errors.push({ file: entry.rel, message: `Snapshot checksum mismatch for ${entry.snapshotFile}` });
      continue;
    }

    if (!opts.dryRun) {
      if (existed) writeAtomic(targetAbs, beforeBytes);
      else writeOutputAtomic(targetAbs, beforeBytes);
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
