import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../src/core/safe-write.js';
import { makeDir } from './helpers.js';

describe('writeAtomic does not follow a pre-created temporary link (SEC-009)', () => {
  it('a symlink at the old predictable temporary name does not receive the new bytes', () => {
    const d = makeDir({ 'a.js': 'one\n' });
    const victim = path.join(d, 'victim.txt');
    writeFileSync(victim, 'SAFE\n');
    symlinkSync(victim, path.join(d, `.a.js.nexus-${process.pid}-0.tmp`));
    writeAtomic(path.join(d, 'a.js'), 'two\n');
    expect(readFileSync(victim, 'utf8')).toBe('SAFE\n');
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe('two\n');
    const planted = `.a.js.nexus-${process.pid}-0.tmp`;
    expect(readdirSync(d).filter((n) => n.endsWith('.tmp'))).toEqual([planted]);
  });
});
