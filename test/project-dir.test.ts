/** T56 / Q3: a missing project folder is a refusal (NX-E101, exit 2), not CLEAN. */
import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertProjectDir } from '../src/core/project-dir.js';
import { NexusRefusal } from '../src/core/error-catalogue.js';
import { makeDir } from './helpers.js';

describe('assertProjectDir', () => {
  it('passes for an existing folder, including an empty one', () => {
    expect(() => assertProjectDir(makeDir({ 'a.js': 'x' }))).not.toThrow();
    expect(() => assertProjectDir(makeDir({}))).not.toThrow();
  });
  it('a missing folder is NX-E101 and names the path as typed', () => {
    const missing = path.join(tmpdir(), 'nx-no-such-folder-q3');
    let err: unknown;
    try { assertProjectDir(missing); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(NexusRefusal);
    expect((err as NexusRefusal).code).toBe('NX-E101');
    expect((err as Error).message).toContain(missing);
    expect((err as Error).message).toContain('\nNext: ');
  });
  it('a file is not a project folder', () => {
    const d = makeDir({ 'a.js': 'x' });
    expect(() => assertProjectDir(path.join(d, 'a.js'))).toThrow(/NX-E101/);
    writeFileSync(path.join(d, 'b'), '');
  });
});
