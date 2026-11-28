import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('nexus run --type-aware (Phase 3)', () => {
  it('promotes typed string new Buffer(x) and typed number fs.truncate(fd) to SAFE when tsconfig.json is present', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-ta-run-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ta-svc', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true }, include: ['src/**/*.ts'] }));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const file = path.join(dir, 'src', 'index.ts');
    writeFileSync(file, `import fs from 'node:fs';
export function encode(msg: string): Buffer {
  return new Buffer(msg);
}
export function trimFile(fd: number): void {
  fs.truncate(fd, 0, () => {});
}
`);

    // Without --type-aware, both stay REVIEW
    const withoutTa = await runRecipes(dir, ['nexus.buffer-ctor-literal', 'nexus.fs-truncate-fd'], { write: false });
    expect(withoutTa.totalEdits).toBe(0);

    // With --type-aware, both are promoted to SAFE and rewritten
    const withTa = await runRecipes(dir, ['nexus.buffer-ctor-literal', 'nexus.fs-truncate-fd'], { write: true, force: true, typeAware: true });
    expect(withTa.typeAware).toEqual({ enabled: true, tsconfigFound: true });
    expect(withTa.totalEdits).toBe(2);
    const updated = readFileSync(file, 'utf8');
    expect(updated).toContain('return Buffer.from(msg);');
    expect(updated).toContain('fs.ftruncate(fd, 0, () => {});');
  });
});
