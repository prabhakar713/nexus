import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  classifyPolyglotFile,
  NoopProgressReporter,
  summarizePolyglotRepo,
} from '../src/core/polyglot.js';
import { getRecipeBom, RECIPE_BOMS, resolveRecipeBom } from '../src/recipes/bom.js';

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('Phase 9: rewrite-polyglot classifier & rewrite-recipe-bom bundles', () => {
  it('T79: classifies polyglot files, summarizes a repo safely without following symlinks, and tracks progress', async () => {
    expect(classifyPolyglotFile('src/index.ts')).toBe('typescript');
    expect(classifyPolyglotFile('src/app.mjs')).toBe('javascript');
    expect(classifyPolyglotFile('Dockerfile')).toBe('docker');
    expect(classifyPolyglotFile('.github/workflows/ci.yml')).toBe('yaml');
    expect(classifyPolyglotFile('package.json')).toBe('json');
    expect(classifyPolyglotFile('infra/main.tf')).toBe('hcl');
    expect(classifyPolyglotFile('scripts/start.sh')).toBe('shell');

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-poly-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(path.join(dir, 'package.json'), '{"name":"svc"}\n');
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:24-slim\n');
    writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    symlinkSync(path.join(dir, 'package.json'), path.join(dir, 'link.json'));

    const steps: number[] = [];
    const progress = new NoopProgressReporter((n) => steps.push(n));
    const summary = await summarizePolyglotRepo(dir, progress);
    expect(summary.totalFiles).toBe(3);
    expect(summary.counts.typescript).toBe(1);
    expect(summary.counts.json).toBe(1);
    expect(summary.counts.docker).toBe(1);
    expect(steps.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('T80: defines curated Node 24 recipe BOMs and resolves every referenced recipe', () => {
    expect(RECIPE_BOMS.length).toBeGreaterThanOrEqual(3);
    for (const bom of RECIPE_BOMS) {
      expect(getRecipeBom(bom.id)?.id).toBe(bom.id);
      const resolved = resolveRecipeBom(bom.id);
      expect(resolved.code.length + resolved.config.length).toBe(bom.recipes.length);
    }
    expect(() => resolveRecipeBom('nexus.bom.nonexistent')).toThrow();
  });
});
