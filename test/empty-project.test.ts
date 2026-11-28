/** A missing folder or a folder NEXUS reads nothing from must not be CLEAN with exit 0. */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const cli = (...args: string[]) => capture(() => main(['node', 'nexus', ...args]));

describe('missing or empty project folder', () => {
  it('detect on a missing folder exits 2 and does not print CLEAN', async () => {
    const missing = path.join(tmpdir(), `nx-missing-detect-${process.pid}`);
    const r = await cli('detect', missing);
    expect(r.code).toBe(2);
    expect(r.err).toContain('NX-E101');
    expect(r.out).not.toContain('CLEAN');
  });

  it('detect on an empty folder exits 2 and does not print CLEAN', async () => {
    const r = await cli('detect', makeDir({}));
    expect(r.code).toBe(2);
    expect(r.err).toContain('NX-E304');
    expect(r.out).not.toContain('CLEAN');
  });

  it('detect on a folder with no source and no configuration file exits 2', async () => {
    const r = await cli('detect', makeDir({ 'README.txt': 'notes\n' }));
    expect(r.code).toBe(2);
    expect(r.err).toContain('NX-E304');
    expect(r.out).not.toContain('CLEAN');
  });

  it('detect on one clean source file is still CLEAN with exit 0', async () => {
    const r = await cli('detect', makeDir({ 'a.js': 'const a = 1;\n' }));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).verdict).toBe('CLEAN');
  });

  it('report on an empty folder exits 2 and writes nothing', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'nx-ev-empty-'));
    const r = await cli('report', makeDir({}), '--from', '18', '--to', '24', '--out', out);
    expect(r.code).toBe(2);
    expect(r.err).toContain('NX-E304');
    expect(r.out).not.toContain('CLEAN');
    expect(existsSync(path.join(out, 'report.json'))).toBe(false);
    expect(existsSync(path.join(out, 'report.md'))).toBe(false);
  });

  it('scan on a missing folder exits 2', async () => {
    const missing = path.join(tmpdir(), `nx-missing-scan-${process.pid}`);
    const r = await cli('scan', missing);
    expect(r.code).toBe(2);
    expect(r.err).toContain('NX-E101');
    expect(r.out).not.toContain('CLEAN');
  });
});
