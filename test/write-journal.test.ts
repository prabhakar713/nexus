import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beginJournal, recoverJournal } from '../src/core/write-journal.js';
import { runRecipes } from '../src/core/runner.js';
import { makeRepo } from './helpers.js';

describe('a killed multi-file write is restored by the next run', () => {
  it.skipIf(process.platform === 'win32')('puts both files back, deletes a regular temp, and leaves a symlink temp', () => {
    const dir = makeRepo({ 'a.js': 'one\n', 'b.js': 'two\n' });
    beginJournal(dir, [
      { abs: path.join(dir, 'a.js'), rel: 'a.js', before: Buffer.from('one\n') },
      { abs: path.join(dir, 'b.js'), rel: 'b.js', before: Buffer.from('two\n') },
    ]);
    writeFileSync(path.join(dir, 'a.js'), 'NEW\n');
    writeFileSync(path.join(dir, '.a.js.nexus-9-0123456789abcdef.tmp'), 'partial');
    const link = path.join(dir, '.b.js.nexus-9-fedcba9876543210.tmp');
    symlinkSync(path.join(dir, 'a.js'), link);
    const rec = recoverJournal(dir);
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('one\n');
    expect(readFileSync(path.join(dir, 'b.js'), 'utf8')).toBe('two\n');
    expect(existsSync(path.join(dir, '.a.js.nexus-9-0123456789abcdef.tmp'))).toBe(false);
    expect(existsSync(link)).toBe(true);
    expect(rec).toMatchObject({ restored: ['a.js', 'b.js'], left: ['.b.js.nexus-9-fedcba9876543210.tmp'] });
    expect(existsSync(path.join(dir, '.git', 'nexus-recovery', 'open.json'))).toBe(false);
    const log = readFileSync(path.join(dir, '.git', 'nexus-recovery.log'), 'utf8');
    expect(log).toContain('"event":"recovered"');
    expect(log).not.toContain('NEW');
  });

  it('a record that is not JSON is left in place and no file is changed', () => {
    const dir = makeRepo({ 'a.js': 'one\n' });
    const open = path.join(dir, '.git', 'nexus-recovery');
    beginJournal(dir, [{ abs: path.join(dir, 'a.js'), rel: 'a.js', before: Buffer.from('one\n') }]);
    writeFileSync(path.join(dir, 'a.js'), 'NEW\n');
    writeFileSync(path.join(open, 'open.json'), '{');
    const rec = recoverJournal(dir);
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('NEW\n');
    expect(rec?.left).toEqual(['open.json']);
    expect(existsSync(path.join(open, 'open.json'))).toBe(true);
  });

  it('the next write restores the killed files before it checks that the tree is clean', async () => {
    const dir = makeRepo({ 'a.js': 'one\n', 'b.js': 'two\n' });
    beginJournal(dir, [
      { abs: path.join(dir, 'a.js'), rel: 'a.js', before: Buffer.from('one\n') },
      { abs: path.join(dir, 'b.js'), rel: 'b.js', before: Buffer.from('two\n') },
    ]);
    writeFileSync(path.join(dir, 'a.js'), 'NEW\n');
    const report = await runRecipes(dir, ['nexus.util-is-array'], { write: true });
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('one\n');
    expect(report.recovered).toEqual(['a.js', 'b.js']);
    expect(report.errors).toEqual([]);
    expect(existsSync(path.join(dir, '.git', 'nexus-recovery', 'open.json'))).toBe(false);
  });
});
