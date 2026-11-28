/**
 * typescript 7.0.2's package entry exports only a version string (no compiler API).
 * The build uses TypeScript 6.0.2, which has a JavaScript entry. Production code parses with the
 * TypeScript that ts-morph bundles, and never imports the 'typescript' package.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ts } from 'ts-morph';

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : e.name.endsWith('.ts') ? [p] : [];
  });
}

const IMPORTS_TYPESCRIPT = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]typescript['"]/;

describe('typescript entry', () => {
  it('typescript 7 is not a direct dependency; the dev compiler is 6.0.2', () => {
    const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.dependencies.typescript).toBeUndefined();
    expect(pkg.devDependencies.typescript).toBe('6.0.2');
  });

  it('no production source imports the typescript package', () => {
    const root = path.resolve(import.meta.dirname, '../src');
    const hits = tsFiles(root).filter((file) => IMPORTS_TYPESCRIPT.test(readFileSync(file, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('parsing uses the compiler bundled in ts-morph, and the dev package loads createSourceFile', async () => {
    expect(typeof ts.createSourceFile).toBe('function');
    expect(ts.version.startsWith('7.')).toBe(false);
    const compiler = await import('typescript');
    expect(compiler.version).toBe('6.0.2');
    expect(typeof compiler.createSourceFile).toBe('function');
  });
});
