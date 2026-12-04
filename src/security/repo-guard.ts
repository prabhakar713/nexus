/**
 * Secure Repository Processing & Production Configuration Validation (Task 10 Phases 3 & 12).
 *
 * Enforces:
 *  - Path traversal & Zip-Slip/Tar-Slip protection
 *  - Symlink escape rejection via realpath boundary checks
 *  - Configurable maxDepth, maxFiles, maxFileBytes, and sensitive path exclusions
 *  - Strict Zod-validated ProductionPlatformConfig with safe defaults
 */

import fg from 'fast-glob';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MAX_FILE_BYTES, SOURCE_GLOB, SOURCE_IGNORE } from '../core/files.js';
import { isInsideReal } from '../core/inside.js';

export interface BoundedScanOptions {
  maxDepth?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  excludeGlobs?: string[];
  signal?: AbortSignal;
}

export interface BoundedScanResult {
  rootRealPath: string;
  files: string[];
  truncatedByMaxFiles: boolean;
  skippedSymlinks: string[];
  skippedOversized: string[];
  skippedUnsafePaths: string[];
}

export const DEFAULT_SENSITIVE_EXCLUSIONS = [
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/.npmrc',
  '**/.ssh/**',
] as const;

/** Validate that a candidate path stays strictly inside `rootDir` without null bytes or symlink escapes. */
export function validateSafeRepoPath(rootDir: string, candidatePath: string): { ok: true; realPath: string } | { ok: false; reason: string } {
  if (candidatePath.includes('\0')) {
    return { ok: false, reason: 'Null byte in path' };
  }
  const absRoot = path.resolve(rootDir);
  const absCandidate = path.resolve(absRoot, candidatePath);
  if (!isInsideReal(absRoot, absCandidate)) {
    return { ok: false, reason: 'Path escapes repository root' };
  }
  if (existsSync(absCandidate)) {
    const st = lstatSync(absCandidate);
    if (st.isSymbolicLink()) {
      return { ok: false, reason: 'Symbolic link rejected' };
    }
    const realRoot = realpathSync(absRoot);
    const realTarget = realpathSync(absCandidate);
    if (!isInsideReal(realRoot, realTarget)) {
      return { ok: false, reason: 'Realpath escapes repository root' };
    }
    return { ok: true, realPath: realTarget };
  }
  return { ok: true, realPath: absCandidate };
}

/** Validate archive entry paths (Zip-Slip / Tar-Slip protection) before extraction. */
export function validateArchiveEntryPath(destRoot: string, entryName: string): { ok: true; targetPath: string } | { ok: false; reason: string } {
  if (!entryName || entryName.includes('\0')) {
    return { ok: false, reason: 'Invalid or null-byte archive entry name' };
  }
  if (path.isAbsolute(entryName) || /^[a-zA-Z]:[\\/]/.test(entryName)) {
    return { ok: false, reason: 'Absolute archive entry path rejected' };
  }
  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'));
  if (normalized === '..' || normalized.startsWith('../')) {
    return { ok: false, reason: 'Archive path traversal (..) rejected' };
  }
  const absRoot = path.resolve(destRoot);
  const target = path.resolve(absRoot, normalized);
  if (!isInsideReal(absRoot, target)) {
    return { ok: false, reason: 'Resolved archive path escapes destination root' };
  }
  return { ok: true, targetPath: target };
}

/** Bounded, symlink-safe repository scanner with depth, file-count, and size limits. */
export async function scanRepositoryBounded(rootDir: string, opts: BoundedScanOptions = {}): Promise<BoundedScanResult> {
  if (opts.signal?.aborted) {
    throw new Error('Repository scan cancelled via AbortSignal');
  }
  const rootRealPath = realpathSync(path.resolve(rootDir));
  const maxDepth = Math.max(1, opts.maxDepth ?? 20);
  const maxFiles = Math.max(1, opts.maxFiles ?? 10_000);
  const maxFileBytes = Math.max(1024, opts.maxFileBytes ?? MAX_FILE_BYTES);
  const ignore = [...SOURCE_IGNORE, ...DEFAULT_SENSITIVE_EXCLUSIONS, ...(opts.excludeGlobs ?? [])];

  const discovered = (
    await fg(SOURCE_GLOB, {
      cwd: rootRealPath,
      ignore,
      deep: maxDepth,
      onlyFiles: true,
      followSymbolicLinks: false,
    })
  ).sort();

  const files: string[] = [];
  const skippedSymlinks: string[] = [];
  const skippedOversized: string[] = [];
  const skippedUnsafePaths: string[] = [];
  let truncatedByMaxFiles = false;

  for (const rel of discovered) {
    if (opts.signal?.aborted) {
      throw new Error('Repository scan cancelled via AbortSignal');
    }
    if (files.length >= maxFiles) {
      truncatedByMaxFiles = true;
      break;
    }
    const check = validateSafeRepoPath(rootRealPath, rel);
    if (!check.ok) {
      if (check.reason.includes('Symbolic')) skippedSymlinks.push(rel);
      else skippedUnsafePaths.push(rel);
      continue;
    }
    try {
      const st = lstatSync(check.realPath);
      if (st.size > maxFileBytes) {
        skippedOversized.push(rel);
        continue;
      }
      files.push(rel);
    } catch {
      skippedUnsafePaths.push(rel);
    }
  }

  return {
    rootRealPath,
    files,
    truncatedByMaxFiles,
    skippedSymlinks,
    skippedOversized,
    skippedUnsafePaths,
  };
}

export const ProductionPlatformConfigSchema = z.object({
  supportedMajors: z.array(z.number().int().min(14).max(26)).min(1).default([14, 16, 18, 20, 22, 24]),
  scanner: z.object({
    maxDepth: z.number().int().min(1).max(100).default(20),
    maxFiles: z.number().int().min(1).max(200_000).default(10_000),
    maxFileBytes: z.number().int().min(1024).max(50 * 1024 * 1024).default(MAX_FILE_BYTES),
    excludeGlobs: z.array(z.string()).default([...DEFAULT_SENSITIVE_EXCLUSIONS]),
  }).default({
    maxDepth: 20,
    maxFiles: 10_000,
    maxFileBytes: MAX_FILE_BYTES,
    excludeGlobs: [...DEFAULT_SENSITIVE_EXCLUSIONS],
  }),
  runtimeValidation: z.object({
    provider: z.enum(['docker', 'isolated-host']).default('docker'),
    timeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
    memoryMb: z.number().int().min(128).max(16_384).default(1024),
    cpus: z.string().min(1).default('1.0'),
    allowNetwork: z.boolean().default(false),
  }).default({
    provider: 'docker',
    timeoutMs: 60_000,
    memoryMb: 1024,
    cpus: '1.0',
    allowNetwork: false,
  }),
  concurrency: z.object({
    maxJobs: z.number().int().min(1).max(64).default(4),
  }).default({ maxJobs: 4 }),
  logging: z.object({
    level: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    redactSecrets: z.literal(true).default(true),
  }).default({ level: 'info', redactSecrets: true }),
});

export type ProductionPlatformConfig = z.infer<typeof ProductionPlatformConfigSchema>;

export function validateProductionConfig(raw: unknown): { ok: true; config: ProductionPlatformConfig } | { ok: false; errors: string[] } {
  const parsed = ProductionPlatformConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }
  return { ok: true, config: parsed.data };
}
