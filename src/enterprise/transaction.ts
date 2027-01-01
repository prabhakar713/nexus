/**
 * Transaction-Safe Migration Workflow (Phase 2).
 *
 * Wraps existing `write-journal.ts` (crash recovery) and `enterprise/rollback.ts`
 * (SHA-256 snapshot manifests) with:
 *   - Exclusive concurrent-job lock (`.nexus-enterprise/migration.lock`)
 *   - Pre-migration file snapshot & optimistic concurrency verification
 *   - Interrupted / partial migration detection
 *   - Reproducible execution history (`.nexus-enterprise/history.jsonl`)
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { hostname } from 'node:os';
import { writeOutputAtomic } from '../core/safe-write.js';
import { listSourceFiles } from '../core/files.js';
import { isInsideReal } from '../core/inside.js';
import { recoverJournal, type Recovery } from '../core/write-journal.js';
import { createRollbackManifest, executeRollback, type RollbackResult } from './rollback.js';

export interface MigrationLockInfo {
  migrationId: string;
  pid: number;
  hostname?: string;
  startedAt: string;
  projectDir: string;
}

export interface TransactionCheckpoint {
  name: string;
  timestamp: string;
  detail?: string;
}

export interface MigrationHistoryEntry {
  schema: 1;
  migrationId: string;
  projectDir: string;
  status: 'started' | 'committed' | 'rolled-back' | 'failed';
  startedAt: string;
  finishedAt?: string;
  checkpoints: TransactionCheckpoint[];
  manifestPath?: string;
  error?: string;
}

export interface ActiveTransaction {
  migrationId: string;
  projectDir: string;
  stateDir: string;
  startedAt: string;
  baselineHashes: Map<string, string>;
  checkpoints: TransactionCheckpoint[];
  phase?: 'active' | 'committed' | 'aborted';
}

function enterpriseDir(projectDir: string): string {
  return path.join(path.resolve(projectDir), '.nexus-enterprise');
}

function lockFilePath(projectDir: string): string {
  return path.join(enterpriseDir(projectDir), 'migration.lock');
}

function historyFilePath(projectDir: string): string {
  return path.join(enterpriseDir(projectDir), 'history.jsonl');
}

function sha256File(absPath: string): string {
  return createHash('sha256').update(readFileSync(absPath)).digest('hex');
}

export function acquireMigrationLock(projectDir: string, migrationId: string): MigrationLockInfo {
  const absDir = path.resolve(projectDir);
  const entDir = enterpriseDir(absDir);
  if (!isInsideReal(absDir, entDir)) throw new Error('Unsafe migration state directory');
  mkdirSync(entDir, { recursive: true, mode: 0o700 });
  if (!lstatSync(entDir).isDirectory()) throw new Error('Unsafe migration state directory');
  const lp = lockFilePath(absDir);
  const info: MigrationLockInfo = {
    migrationId,
    pid: process.pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
    projectDir: absDir,
  };
  try {
    writeFileSync(lp, JSON.stringify(info, null, 2) + '\n', { flag: 'wx', encoding: 'utf8', mode: 0o600 });
    return info;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      let existing = '';
      try {
        existing = readFileSync(lp, 'utf8').trim();
      } catch {
        existing = 'unknown';
      }
      throw new Error(`Concurrent migration job already holds lock at ${lp}: ${existing}`);
    }
    throw e;
  }
}

export type MigrationLockStatus = 'absent' | 'active' | 'stale' | 'unknown';

/** Read-only inspection. Never automatically remove a lock based solely on age or PID. */
export function inspectMigrationLock(projectDir: string): MigrationLockStatus {
  const root = path.resolve(projectDir);
  const lp = lockFilePath(root);
  try {
    if (!isInsideReal(root, lp) || !lstatSync(lp).isFile()) return 'unknown';
    const info = JSON.parse(readFileSync(lp, 'utf8')) as Partial<MigrationLockInfo>;
    if (info.projectDir !== root || info.hostname !== hostname() ||
        typeof info.migrationId !== 'string' || !Number.isSafeInteger(info.pid) ||
        info.pid === undefined || info.pid <= 0) return 'unknown';
    try {
      process.kill(info.pid, 0);
      return 'active';
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === 'ESRCH' ? 'stale' : code === 'EPERM' ? 'active' : 'unknown';
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'unknown';
  }
}

export function releaseMigrationLock(projectDir: string, migrationId?: string): void {
  const lp = lockFilePath(path.resolve(projectDir));
  if (!existsSync(lp)) return;
  if (!lstatSync(lp).isFile() || !isInsideReal(path.resolve(projectDir), lp)) {
    throw new Error('Unsafe migration lock path');
  }
  if (migrationId) {
    const info = JSON.parse(readFileSync(lp, 'utf8')) as Partial<MigrationLockInfo>;
    if (info.migrationId !== migrationId || info.pid !== process.pid) {
      throw new Error('Migration lock ownership mismatch');
    }
  }
  rmSync(lp, { force: true });
}

export function getMigrationHistory(projectDir: string): MigrationHistoryEntry[] {
  const hp = historyFilePath(path.resolve(projectDir));
  if (!existsSync(hp)) return [];
  return readFileSync(hp, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as MigrationHistoryEntry);
}

function appendHistory(projectDir: string, entry: MigrationHistoryEntry): void {
  const entDir = enterpriseDir(projectDir);
  mkdirSync(entDir, { recursive: true });
  appendFileSync(historyFilePath(projectDir), JSON.stringify(entry) + '\n', 'utf8');
}

export function detectInterruptedMigration(projectDir: string): {
  interrupted: boolean;
  lockHeld: boolean;
  incompleteHistory: MigrationHistoryEntry[];
  journalRecovery: Recovery | null;
  lockStatus: MigrationLockStatus;
} {
  const absDir = path.resolve(projectDir);
  const lockHeld = existsSync(lockFilePath(absDir));
  const history = getMigrationHistory(absDir);
  const byId = new Map<string, MigrationHistoryEntry>();
  for (const h of history) byId.set(h.migrationId, h);
  const incompleteHistory = [...byId.values()].filter((h) => h.status === 'started');
  // Recovery mutates files. Hold the same exclusive lock as migration jobs.
  let journalRecovery: Recovery | null = null;
  let recoveryBlocked = lockHeld;
  if (!lockHeld) {
    const recoveryId = `recovery-${process.pid}-${Date.now()}`;
    let acquired = false;
    try {
      acquireMigrationLock(absDir, recoveryId);
      acquired = true;
    } catch (error) {
      if (!existsSync(lockFilePath(absDir))) throw error;
      recoveryBlocked = true;
    }
    if (acquired) {
      try {
        journalRecovery = recoverJournal(absDir);
      } finally {
        releaseMigrationLock(absDir, recoveryId);
      }
    }
  }
  const interrupted =
    recoveryBlocked ||
    incompleteHistory.length > 0 ||
    Boolean(journalRecovery && (journalRecovery.restored.length > 0 || journalRecovery.left.length > 0));
  return { interrupted, lockHeld: recoveryBlocked, incompleteHistory, journalRecovery, lockStatus: inspectMigrationLock(absDir) };
}

/**
 * Explicit recovery of a previously interrupted transaction. Refuses concurrent
 * jobs and preserves unknown or developer-modified files for manual review.
 */
export function reconcileInterruptedTransaction(projectDir: string, migrationId: string): RollbackResult {
  const root = path.resolve(projectDir);
  const recoveryId = `reconcile-${process.pid}-${Date.now()}`;
  acquireMigrationLock(root, recoveryId);
  try {
    const history = getMigrationHistory(root).filter(entry => entry.migrationId === migrationId);
    const latest = history[history.length - 1];
    if (!latest || latest.status !== 'started' || latest.projectDir !== root || !latest.manifestPath) {
      throw new Error('No recoverable interrupted transaction with a persisted manifest');
    }
    const manifestPath = latest.manifestPath;
    if (!isInsideReal(enterpriseDir(root), manifestPath) || !lstatSync(manifestPath).isFile()) {
      throw new Error('Unsafe recovery manifest');
    }
    const journal = recoverJournal(root);
    if (journal && journal.left.length > 0) throw new Error('Write journal recovery incomplete');
    const result = executeRollback(manifestPath, { projectDir: root });
    const complete = result.errors.length === 0 && result.skippedDeveloperModified.length === 0;
    appendHistory(root, {
      ...latest,
      status: complete ? 'rolled-back' : 'started',
      ...(complete ? { finishedAt: new Date().toISOString() } : {}),
      checkpoints: [...latest.checkpoints, {
        name: complete ? 'reconciled' : 'reconciliation-incomplete',
        timestamp: new Date().toISOString(),
      }],
      ...(!complete ? { error: 'Recovery requires manual review' } : {}),
    });
    return result;
  } finally {
    releaseMigrationLock(root, recoveryId);
  }
}

export async function beginTransaction(
  projectDir: string,
  migrationId = `mig-${Date.now()}-${process.pid}`,
): Promise<ActiveTransaction> {
  const absDir = path.resolve(projectDir);
  acquireMigrationLock(absDir, migrationId);

  const baselineHashes = new Map<string, string>();
  try {
    const files = await listSourceFiles(absDir);
    for (const rel of files) {
      const abs = path.join(absDir, rel);
      if (!isInsideReal(absDir, abs)) continue;
      if (!lstatSync(abs).isFile()) continue;
      baselineHashes.set(rel, sha256File(abs));
    }
  } catch (e) {
    releaseMigrationLock(absDir, migrationId);
    throw e;
  }

  const startedAt = new Date().toISOString();
  const checkpoints: TransactionCheckpoint[] = [
    { name: 'snapshot-captured', timestamp: startedAt, detail: `${baselineHashes.size} file(s) hashed` },
  ];

  try {
    appendHistory(absDir, {
      schema: 1,
      migrationId,
      projectDir: absDir,
      status: 'started',
      startedAt,
      checkpoints,
    });
  } catch (error) {
    releaseMigrationLock(absDir, migrationId);
    throw error;
  }

  return {
    migrationId,
    projectDir: absDir,
    stateDir: enterpriseDir(absDir),
    startedAt,
    baselineHashes,
    checkpoints,
    phase: 'active',
  };
}

/**
 * Optimistic concurrency guard: verifies no tracked file was modified externally
 * after the pre-migration snapshot was captured.
 */
export function verifyOptimisticConcurrency(tx: ActiveTransaction, targetFiles?: string[]): string[] {
  const conflicts: string[] = [];
  const list = targetFiles ?? [...tx.baselineHashes.keys()];
  for (const rel of list) {
    const expected = tx.baselineHashes.get(rel);
    if (!expected) continue;
    const abs = path.join(tx.projectDir, rel);
    if (!existsSync(abs)) {
      conflicts.push(`${rel} (deleted externally)`);
      continue;
    }
    try {
      const before = lstatSync(abs);
      if (!isInsideReal(tx.projectDir, abs) || before.isSymbolicLink() || !before.isFile()) {
        conflicts.push(`${rel} (unsafe file replacement after snapshot)`);
        continue;
      }
      const actual = sha256File(abs);
      const after = lstatSync(abs);
      if (!isInsideReal(tx.projectDir, abs) || !after.isFile() ||
          before.dev !== after.dev || before.ino !== after.ino ||
          before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
          before.ctimeMs !== after.ctimeMs || actual !== expected) {
        conflicts.push(`${rel} (modified externally after snapshot)`);
      }
    } catch {
      // A disappearing or unreadable file must block migration, not escape verification.
      conflicts.push(`${rel} (unable to verify baseline file)`);
    }
  }
  return conflicts;
}

/**
 * Persist recovery metadata without storing source content in transaction history.
 * A started record remains recoverable until a terminal history record exists.
 */
export function persistTransactionProgress(tx: ActiveTransaction, manifestPath?: string): void {
  assertActiveTransaction(tx);
  if (manifestPath && (!isInsideReal(tx.stateDir, manifestPath) || !lstatSync(manifestPath).isFile())) {
    throw new Error('Unsafe transaction manifest path');
  }
  appendHistory(tx.projectDir, {
    schema: 1,
    migrationId: tx.migrationId,
    projectDir: tx.projectDir,
    status: 'started',
    startedAt: tx.startedAt,
    checkpoints: [...tx.checkpoints],
    ...(manifestPath ? { manifestPath } : {}),
  });
}

function assertActiveTransaction(tx: ActiveTransaction): void {
  if (tx.phase && tx.phase !== 'active') throw new Error('Transaction is already finalized');
  const lp = lockFilePath(tx.projectDir);
  if (!isInsideReal(tx.projectDir, lp) || !lstatSync(lp).isFile()) {
    throw new Error('Unsafe transaction lock');
  }
  const owner = JSON.parse(readFileSync(lp, 'utf8')) as Partial<MigrationLockInfo>;
  if (owner.migrationId !== tx.migrationId || owner.pid !== process.pid ||
      owner.projectDir !== tx.projectDir) throw new Error('Transaction lock ownership mismatch');
}

export function addCheckpoint(tx: ActiveTransaction, name: string, detail?: string): void {
  assertActiveTransaction(tx);
  tx.checkpoints.push({ name, timestamp: new Date().toISOString(), ...(detail ? { detail } : {}) });
}

export function commitTransaction(
  tx: ActiveTransaction,
  changes: Array<{ rel: string; before: Buffer; after: Buffer }>,
): { manifestPath: string } {
  assertActiveTransaction(tx);
  const { manifestPath } = createRollbackManifest(tx.migrationId, tx.projectDir, changes, tx.stateDir);
  addCheckpoint(tx, 'committed', `${changes.length} file(s) persisted in rollback manifest`);
  appendHistory(tx.projectDir, {
    schema: 1,
    migrationId: tx.migrationId,
    projectDir: tx.projectDir,
    status: 'committed',
    startedAt: tx.startedAt,
    finishedAt: new Date().toISOString(),
    checkpoints: tx.checkpoints,
    manifestPath,
  });
  tx.phase = 'committed';
  releaseMigrationLock(tx.projectDir, tx.migrationId);
  return { manifestPath };
}

export function abortAndRollbackTransaction(
  tx: ActiveTransaction,
  reason: string,
  manifestPath?: string,
  incompleteCoverage = false,
): { rollback: RollbackResult | null } {
  assertActiveTransaction(tx);
  let rollback: RollbackResult | null = null;
  let failure: string | undefined = incompleteCoverage ? 'Rollback snapshot coverage incomplete' : undefined;
  try {
    if (manifestPath) {
      if (!existsSync(manifestPath)) {
        failure = 'Rollback manifest is missing';
      } else {
        rollback = executeRollback(manifestPath, { projectDir: tx.projectDir });
        if (rollback.errors.length || rollback.skippedDeveloperModified.length) {
          failure = 'Rollback incomplete: errors or developer modifications remain';
        }
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  const status = failure ? 'failed' : 'rolled-back';
  const detail = failure ? `${reason}: ${failure}` : reason;
  try {
    addCheckpoint(tx, status, detail);
    appendHistory(tx.projectDir, {
      schema: 1,
      migrationId: tx.migrationId,
      projectDir: tx.projectDir,
      status,
      startedAt: tx.startedAt,
      finishedAt: new Date().toISOString(),
      checkpoints: tx.checkpoints,
      ...(manifestPath ? { manifestPath } : {}),
      error: detail,
    });
  } finally {
    tx.phase = 'aborted';
    releaseMigrationLock(tx.projectDir, tx.migrationId);
  }
  if (failure && !rollback) throw new Error(detail);
  return { rollback };
}

export interface CheckpointedStep {
  id: string;
  run: () => Promise<void> | void;
}

export interface CheckpointedRunResult {
  migrationId: string;
  completedSteps: string[];
  skippedAlreadyDone: string[];
  resumed: boolean;
}

/**
 * WS7.2 Checkpoint & Resume Runner: persists completed step IDs to
 * `.nexus-enterprise/checkpoints/<migrationId>.json` so interrupted runs
 * resume from the next incomplete step without repeating completed work.
 */
export async function runCheckpointedSteps(
  projectDir: string,
  migrationId: string,
  steps: CheckpointedStep[],
  signal?: AbortSignal,
): Promise<CheckpointedRunResult> {
  if (!/^[a-zA-Z0-9._-]+$/.test(migrationId) || migrationId.includes('..') || migrationId === '.') {
    throw new Error('Invalid checkpoint migration ID');
  }
  const ids = steps.map(step => step.id);
  if (ids.some(id => !id.trim()) || new Set(ids).size !== ids.length) {
    throw new Error('Checkpoint step IDs must be nonempty and unique');
  }
  const cpDir = path.join(enterpriseDir(projectDir), 'checkpoints');
  mkdirSync(cpDir, { recursive: true });
  const cpFile = path.join(cpDir, `${migrationId}.json`);
  if (!isInsideReal(path.resolve(projectDir), cpFile)) {
    throw new Error('Checkpoint path escapes project directory');
  }
  const doneSet = new Set<string>();
  if (existsSync(cpFile)) {
    if (!lstatSync(cpFile).isFile()) throw new Error('Unsafe checkpoint file');
    const parsed = JSON.parse(readFileSync(cpFile, 'utf8')) as {
      migrationId?: string; completedSteps?: string[]; stepIds?: string[];
    };
    if (parsed.migrationId !== migrationId || !Array.isArray(parsed.completedSteps) ||
        parsed.completedSteps.some((id, index) => id !== ids[index]) ||
        (parsed.stepIds !== undefined && JSON.stringify(parsed.stepIds) !== JSON.stringify(ids))) {
      throw new Error('Checkpoint does not match migration plan; refusing unsafe resume');
    }
    for (const id of parsed.completedSteps) doneSet.add(id);
  }
  const resumed = doneSet.size > 0;
  const skippedAlreadyDone: string[] = [];
  for (const step of steps) {
    if (signal?.aborted) {
      throw new Error(`Migration ${migrationId} cancelled via AbortSignal at step ${step.id}.`);
    }
    if (doneSet.has(step.id)) {
      skippedAlreadyDone.push(step.id);
      continue;
    }
    await step.run();
    doneSet.add(step.id);
    writeOutputAtomic(cpFile, JSON.stringify({
      migrationId, stepIds: ids, completedSteps: [...doneSet], updatedAt: new Date().toISOString(),
    }, null, 2) + '\n');
  }
  return { migrationId, completedSteps: [...doneSet], skippedAlreadyDone, resumed };
}
