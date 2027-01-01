import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  acquireMigrationLock, releaseMigrationLock, detectInterruptedMigration,
  beginTransaction, abortAndRollbackTransaction, getMigrationHistory,
  runCheckpointedSteps, verifyOptimisticConcurrency,
} from '../src/enterprise/transaction.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';

describe('transaction V2 regression', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'nexus-tx-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('does not recover while a migration owns the lock', () => {
    acquireMigrationLock(root, 'owner');
    try {
      expect(detectInterruptedMigration(root)).toMatchObject({ lockHeld: true, journalRecovery: null });
      expect(() => acquireMigrationLock(root, 'other')).toThrow();
    } finally { releaseMigrationLock(root, 'owner'); }
  });

  it('releases the lock when history initialization fails', async () => {
    mkdirSync(path.join(root, '.nexus-enterprise', 'history.jsonl'), { recursive: true });
    await expect(beginTransaction(root, 'first')).rejects.toThrow();
    expect(() => acquireMigrationLock(root, 'second')).not.toThrow();
    releaseMigrationLock(root, 'second');
  });

  it('detects external edits to baseline files', async () => {
    const file = path.join(root, 'index.js');
    writeFileSync(file, 'const x = 1;');
    const tx = await beginTransaction(root, 'edit');
    try {
      writeFileSync(file, 'const x = 2;');
      expect(verifyOptimisticConcurrency(tx)).toHaveLength(1);
    } finally { releaseMigrationLock(root, 'edit'); }
  });

  it('NEGATIVE: rejects a non-regular replacement even if its path still exists', async () => {
    const file = path.join(root, 'index.js');
    writeFileSync(file, 'const x = 1;');
    const tx = await beginTransaction(root, 'replacement');
    try {
      rmSync(file);
      mkdirSync(file);
      expect(verifyOptimisticConcurrency(tx)).toEqual([
        'index.js (unsafe file replacement after snapshot)',
      ]);
    } finally { releaseMigrationLock(root, 'replacement'); }
  });

  it('NEGATIVE: refuses to release another transaction lock', () => {
    acquireMigrationLock(root, 'owner');
    try {
      expect(() => releaseMigrationLock(root, 'other')).toThrow(/ownership mismatch/);
      expect(() => acquireMigrationLock(root, 'next')).toThrow();
    } finally { releaseMigrationLock(root, 'owner'); }
  });

  it('NEGATIVE: records partial rollback as failed and preserves a developer edit', async () => {
    const file = path.join(root, 'index.js');
    writeFileSync(file, 'before');
    const tx = await beginTransaction(root, 'partial');
    const { manifestPath } = createRollbackManifest('partial', root, [{
      rel: 'index.js', before: Buffer.from('before'), after: Buffer.from('after'),
    }], tx.stateDir);
    writeFileSync(file, 'developer');
    const { rollback } = abortAndRollbackTransaction(tx, 'validation failed', manifestPath);
    expect(rollback?.skippedDeveloperModified).toEqual(['index.js']);
    expect(getMigrationHistory(root).at(-1)?.status).toBe('failed');
    expect(readFileSync(file, 'utf8')).toBe('developer');
    expect(() => acquireMigrationLock(root, 'next')).not.toThrow();
    releaseMigrationLock(root, 'next');
  });

  it('records missing rollback manifests as failures and releases the lock', async () => {
    const tx = await beginTransaction(root, 'missing');
    expect(() => abortAndRollbackTransaction(tx, 'failure', path.join(root, 'missing.json'))).toThrow();
    expect(getMigrationHistory(root).at(-1)?.status).toBe('failed');
    expect(() => acquireMigrationLock(root, 'next')).not.toThrow();
    releaseMigrationLock(root, 'next');
  });

  it('preserves developer edits during rollback', () => {
    const file = path.join(root, 'index.js');
    writeFileSync(file, 'developer');
    const { manifestPath } = createRollbackManifest('restore', root, [
      { rel: 'index.js', before: Buffer.from('before'), after: Buffer.from('after') },
    ], path.join(root, '.nexus-enterprise'));
    const result = executeRollback(manifestPath, { projectDir: root });
    expect(result.skippedDeveloperModified).toEqual(['index.js']);
    expect(readFileSync(file, 'utf8')).toBe('developer');
  });

  it('resumes completed steps without repeating them and rejects changed plans', async () => {
    const calls: string[] = [];
    const steps = [
      { id: 'first', run: () => { calls.push('first'); } },
      { id: 'second', run: () => { calls.push('second'); } },
    ];
    await runCheckpointedSteps(root, 'resume', steps);
    const result = await runCheckpointedSteps(root, 'resume', steps);
    expect(calls).toEqual(['first', 'second']);
    expect(result.skippedAlreadyDone).toEqual(['first', 'second']);
    await expect(runCheckpointedSteps(root, 'resume', [...steps].reverse())).rejects.toThrow();
  });

  it('rejects duplicate step IDs before execution', async () => {
    const step = { id: 'duplicate', run: () => { throw new Error('must not execute'); } };
    await expect(runCheckpointedSteps(root, 'duplicate', [step, step])).rejects.toThrow(/unique/);
  });

  it('fails closed on corrupted checkpoint data', async () => {
    const dir = path.join(root, '.nexus-enterprise', 'checkpoints');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'corrupt.json'), '{');
    await expect(runCheckpointedSteps(root, 'corrupt', [])).rejects.toThrow();
  });
});
