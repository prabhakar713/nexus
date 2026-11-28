import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runFix } from '../src/commands/fix.js';

const temps: string[] = [];
function makeTmp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-fix-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('nexus fix (IMP-03)', () => {
  it('finds Buffer, util.isError, and fs.truncate(fd) REVIEW candidates in dry-run without editing', async () => {
    const proj = makeTmp();
    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'svc', version: '1.0.0' }));
    mkdirSync(path.join(proj, 'src'), { recursive: true });
    const targetFile = path.join(proj, 'src', 'legacy.js');
    const orig = `const util = require('util');
const fs = require('fs');
function f(str, err, fd) {
  const b = new Buffer(str);
  const e = util.isError(err);
  fs.truncate(fd, 0, () => {});
  return [b, e];
}
`;
    writeFileSync(targetFile, orig, 'utf8');

    const res = await runFix(proj);
    expect(res.mode).toBe('dry-run');
    expect(res.candidates.length).toBe(3);
    expect(res.candidates.map((c) => c.kind)).toEqual(['buffer-ctor', 'util-is-error', 'fs-truncate-fd']);
    expect(readFileSync(targetFile, 'utf8')).toBe(orig);
  });

  it('applies accepted fixes with --write --force and verifies valid syntax', async () => {
    const proj = makeTmp();
    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'svc', version: '1.0.0' }));
    mkdirSync(path.join(proj, 'src'), { recursive: true });
    const targetFile = path.join(proj, 'src', 'legacy.js');
    writeFileSync(targetFile, `const util = require('util');
function f(str, err) {
  return [new Buffer(str), util.isError(err)];
}
`, 'utf8');

    const res = await runFix(proj, { write: true, force: true, acceptAll: true });
    expect(res.appliedCount).toBe(2);
    const updated = readFileSync(targetFile, 'utf8');
    expect(updated).toContain('Buffer.from(str)');
    expect(updated).toContain('(err instanceof Error)');
  });
});
