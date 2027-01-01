import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  acquireMigrationLock, releaseMigrationLock, detectInterruptedMigration,
  beginTransaction, abortAndRollbackTransaction, getMigrationHistory,
  runCheckpointedSteps, verifyOptimisticConcurrency,
} from '../src/enterprise/transaction.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';
import { isClean } from '../src/core/git.js';
import { makeRepo } from './helpers.js';

describe('transaction V2 regression', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'nexus-tx-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('keeps a clean Git worktree clean while recording transaction state', async () => {
    const repo = makeRepo({ 'index.js': 'const x = 1;' });
    try {
      expect(isClean(repo)).toBe(true);
      const tx = await beginTransaction(repo, 'clean');
      expect(isClean(repo)).toBe(true);
      expect(getMigrationHistory(repo).at(-1)?.status).toBe('started');
      abortAndRollbackTransaction(tx, 'test complete');
      expect(isClean(repo)).toBe(true);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('isolates transaction state between subprojects of a Git monorepo', async () => {
    const repo = makeRepo({ 'a/index.js': 'const a = 1;', 'b/index.js': 'const b = 2;' });
    const a = path.join(repo, 'a');
    const b = path.join(repo, 'b');
    try {
      const txA = await beginTransaction(a, 'same-id');
      const txB = await beginTransaction(b, 'same-id');
      expect(txA.stateDir).not.toBe(txB.stateDir);
      expect(isClean(repo)).toBe(true);
      abortAndRollbackTransaction(txA, 'test complete');
      abortAndRollbackTransaction(txB, 'test complete');
      expect(getMigrationHistory(a).at(-1)?.projectDir).toBe(a);
      expect(getMigrationHistory(b).at(-1)?.projectDir).toBe(b);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('NEGATIVE: aliases of the same physical worktree cannot acquire a separate lock', () => {
    const repo = makeRepo({ 'index.js': 'const x = 1;' });
    const alias = path.join(root, 'alias');
    try {
      symlinkSync(repo, alias, process.platform === 'win32' ? 'junction' : 'dir');
      acquireMigrationLock(repo, 'owner');
      expect(() => acquireMigrationLock(alias, 'other')).toThrow();
      releaseMigrationLock(repo, 'owner');
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('NEGATIVE: refuses ambiguous legacy and Git metadata state', async () => {
    const repo = makeRepo({ 'index.js': 'const x = 1;' });
    try {
      const tx = await beginTransaction(repo, 'modern');
      abortAndRollbackTransaction(tx, 'test complete');
      mkdirSync(path.join(repo, '.nexus-enterprise'));
      expect(() => acquireMigrationLock(repo, 'other')).toThrow(/Ambiguous migration state/);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('NEGATIVE: retains existing legacy locks rather than creating a second lock', () => {
    const repo = makeRepo({ 'index.js': 'const x = 1;' });
    try {
      mkdirSync(path.join(repo, '.nexus-enterprise'));
      acquireMigrationLock(repo, 'legacy');
      expect(() => acquireMigrationLock(repo, 'new')).toThrow();
      releaseMigrationLock(repo, 'legacy');
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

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
