/**
 * Unified Backup, Integrity Verification & Disaster Recovery Restore (Phase 8).
 *
 * Backs up durable NEXUS state (job queue, campaigns, audit logs, rollback
 * manifests, KB suggestions) with a SHA-256 manifest (`BACKUP_MANIFEST.sha256`),
 * verifies integrity before restore, and never silently deletes existing audit
 * or migration history.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';

export interface BackupFileEntry {
  rel: string;
  sizeBytes: number;
  sha256: string;
}

export interface NexusBackupManifest {
  schema: 1;
  kind: 'nexus-backup-manifest/v1';
  createdAt: string;
  sourceDir: string;
  files: BackupFileEntry[];
}

function walkFiles(root: string, dir = root): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      out.push(...walkFiles(root, full));
    } else if (entry.isFile()) {
      out.push(path.relative(root, full).replace(/\\/g, '/'));
    }
  }
  return out.sort();
}

export function createNexusBackup(stateDir: string, backupDir: string): NexusBackupManifest {
  const absState = path.resolve(stateDir);
  const absBackup = path.resolve(backupDir);
  mkdirSync(absBackup, { recursive: true });

  const rels = walkFiles(absState).filter((r) => r !== 'BACKUP_MANIFEST.sha256');
  const files: BackupFileEntry[] = [];

  for (const rel of rels) {
    const src = path.join(absState, rel);
    const bytes = readFileSync(src);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const dest = path.join(absBackup, 'data', rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeOutputAtomic(dest, bytes);
    files.push({ rel, sizeBytes: statSync(src).size, sha256 });
  }

  const manifest: NexusBackupManifest = {
    schema: 1,
    kind: 'nexus-backup-manifest/v1',
    createdAt: new Date().toISOString(),
    sourceDir: absState,
    files,
  };
  writeOutputAtomic(path.join(absBackup, 'BACKUP_MANIFEST.sha256'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  return manifest;
}

export function verifyNexusBackup(backupDir: string): { valid: boolean; filesChecked: number; errors: string[] } {
  const absBackup = path.resolve(backupDir);
  const manifestPath = path.join(absBackup, 'BACKUP_MANIFEST.sha256');
  if (!existsSync(manifestPath)) {
    return { valid: false, filesChecked: 0, errors: ['Missing BACKUP_MANIFEST.sha256'] };
  }

  let manifest: NexusBackupManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as NexusBackupManifest;
  } catch {
    return { valid: false, filesChecked: 0, errors: ['Corrupted BACKUP_MANIFEST.sha256 JSON'] };
  }

  const errors: string[] = [];
  for (const f of manifest.files) {
    const p = path.join(absBackup, 'data', f.rel);
    if (!existsSync(p)) {
      errors.push(`Missing backup file: ${f.rel}`);
      continue;
    }
    const sha = createHash('sha256').update(readFileSync(p)).digest('hex');
    if (sha !== f.sha256) {
      errors.push(`SHA-256 mismatch for ${f.rel}`);
    }
  }

  return { valid: errors.length === 0, filesChecked: manifest.files.length, errors };
}

export function restoreNexusBackup(
  backupDir: string,
  targetDir: string,
): { restored: string[]; manifest: NexusBackupManifest } {
  const check = verifyNexusBackup(backupDir);
  if (!check.valid) {
    throw new Error(`Refusing restore: backup integrity check failed (${check.errors.join('; ')})`);
  }

  const absBackup = path.resolve(backupDir);
  const absTarget = path.resolve(targetDir);
  const manifest = JSON.parse(readFileSync(path.join(absBackup, 'BACKUP_MANIFEST.sha256'), 'utf8')) as NexusBackupManifest;
  mkdirSync(absTarget, { recursive: true });

  const restored: string[] = [];
  for (const f of manifest.files) {
    const src = path.join(absBackup, 'data', f.rel);
    const dest = path.join(absTarget, f.rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeOutputAtomic(dest, readFileSync(src));
    restored.push(f.rel);
  }

  return { restored, manifest };
}
