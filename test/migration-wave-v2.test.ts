import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineRecipe } from '../src/core/recipe.js';
import { orchestrateMigration } from '../src/core/orchestrator.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';

describe('migration wave integration', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nexus-wave-'));
    writeFileSync(path.join(root, 'a.js'), 'const a = 1;');
    writeFileSync(path.join(root, 'b.js'), 'const b = 2;');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('retains reports for distinct files changed in successive waves', async () => {
    const first = defineRecipe({
      id: 'test-first', description: 'First wave', appliesTo: 22, risk: 'low', bankingSensitive: false,
    }, sf => {
      const start = sf.getFullText().indexOf('a = 1');
      return start < 0 ? [] : [{ confidence: 'SAFE', reason: 'test', startLine: 1, endLine: 1,
        edits: [{ start, end: start + 5, text: 'a = 3' }] }];
    });
    const second = defineRecipe({
      id: 'test-second', description: 'Second wave', appliesTo: 22, risk: 'low', bankingSensitive: false,
      dependsOn: ['test-first'],
    }, sf => {
      const start = sf.getFullText().indexOf('b = 2');
      return start < 0 ? [] : [{ confidence: 'SAFE', reason: 'test', startLine: 1, endLine: 1,
        edits: [{ start, end: start + 5, text: 'b = 4' }] }];
    });
    const report = await orchestrateMigration(root, [first.id, second.id], {
      write: true, force: true, verifyIdempotency: true, recipeImpl: [first, second],
    });
    expect(report.checkpoints.map(cp => cp.status)).toEqual(['completed', 'completed']);
    expect(report.waveReports?.map(wave => wave.changed.map(change => change.file))).toEqual([['a.js'], ['b.js']]);
    expect(report.idempotent).toBe(true);
    expect(readFileSync(path.join(root, 'a.js'), 'utf8')).toBe('const a = 3;');
    expect(readFileSync(path.join(root, 'b.js'), 'utf8')).toBe('const b = 4;');
  });

  it('restores eligible files even when another snapshot is corrupted', () => {
    const changes = ['a.js', 'b.js'].map(rel => ({
      rel, before: Buffer.from('original'), after: readFileSync(path.join(root, rel)),
    }));
    const state = path.join(root, '.nexus-enterprise');
    const { manifestPath } = createRollbackManifest('wave', root, changes, state);
    writeFileSync(path.join(state, 'snapshots', 'wave', '0.bak'), 'corrupt');
    const result = executeRollback(manifestPath, { projectDir: root });
    expect(result.errors.map(error => error.file)).toEqual(['a.js']);
    expect(result.restored).toEqual(['b.js']);
    expect(readFileSync(path.join(root, 'a.js'), 'utf8')).toBe('const a = 1;');
    expect(readFileSync(path.join(root, 'b.js'), 'utf8')).toBe('original');
  });

  it('restores an existing dependency lockfile without overwriting unrelated files', () => {
    const rel = 'package-lock.json';
    const before = Buffer.from('{"lockfileVersion":2}');
    const after = Buffer.from('{"lockfileVersion":3}');
    writeFileSync(path.join(root, rel), after);
    const { manifestPath } = createRollbackManifest('deps', root, [{ rel, before, after }], path.join(root, '.nexus-enterprise'));
    const preview = executeRollback(manifestPath, { projectDir: root, dryRun: true });
    expect(preview.restored).toEqual([rel]);
    expect(readFileSync(path.join(root, rel))).toEqual(after);
    expect(executeRollback(manifestPath, { projectDir: root }).errors).toEqual([]);
    expect(readFileSync(path.join(root, rel))).toEqual(before);
    expect(readFileSync(path.join(root, 'a.js'), 'utf8')).toBe('const a = 1;');
  });
});
