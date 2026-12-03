import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { removeDuplicateObjectKeysRecipe } from '../src/recipes/remove-duplicate-object-keys.js';
import { orderImportsRecipe } from '../src/recipes/order-imports.js';
import { inspectSourceMapContent, inspectSourceMapFile } from '../src/core/source-map-inspect.js';

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts'): { after: string; sites: ReturnType<Recipe['analyse']> } {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('Phase 4: duplicate object keys, order-imports, and bounded source-map inspect', () => {
  it('T67: removes earlier duplicate object keys (last-wins) and leaves computed/unique keys alone', () => {
    const before = 'const cfg = { a: 1, b: 2, a: 3, [dyn]: 4 };\n';
    const { after, sites } = applyRecipe(removeDuplicateObjectKeysRecipe, before);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.confidence).toBe('SAFE');
    expect(after).toBe('const cfg = { b: 2, a: 3, [dyn]: 4 };\n');
    expect(applyRecipe(removeDuplicateObjectKeysRecipe, after).after).toBe(after);
  });

  it('T68: orders ES imports by category and module path and sorts named specifiers', () => {
    const before = [
      "import { z, a } from 'zod';",
      "import fs from 'node:fs';",
      "import 'reflect-metadata';",
      "import * as path from 'node:path';",
      "import type { Foo } from './types.js';",
      '',
      'export const x = 1;',
    ].join('\n');
    const { after, sites } = applyRecipe(orderImportsRecipe, before);
    expect(sites.length).toBeGreaterThan(0);
    expect(after).toBe([
      "import 'reflect-metadata';",
      "import * as path from 'node:path';",
      "import fs from 'node:fs';",
      "import { a, z } from 'zod';",
      "import type { Foo } from './types.js';",
      '',
      'export const x = 1;',
    ].join('\n'));
    expect(applyRecipe(orderImportsRecipe, after).after).toBe(after);
  });

  it('registers both Phase 4 recipes in OPT_IN_RECIPES', () => {
    const resolved = resolveRecipes(['nexus.remove-duplicate-object-keys', 'nexus.order-imports']);
    expect(resolved.config).toEqual([]);
    expect(resolved.code).toHaveLength(2);
  });

  it('T69: inspects valid v3 source maps without leaking sourcesContent and refuses symlinks', () => {
    const raw = JSON.stringify({
      version: 3,
      sources: ['src/a.ts', 'src/b.ts'],
      sourcesContent: ['SECRET_CANARY_DO_NOT_LEAK', 'code'],
      mappings: 'AAAA',
    });
    const res = inspectSourceMapContent(raw);
    expect(res).toEqual({ valid: true, version: 3, sourceCount: 2, hasSourcesContent: true });
    expect(JSON.stringify(res)).not.toContain('SECRET_CANARY_DO_NOT_LEAK');

    const bad = inspectSourceMapContent('{"version": 2}');
    expect(bad.valid).toBe(false);

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-sm-'));
    temps.push(dir);
    const target = path.join(dir, 'real.js.map');
    const link = path.join(dir, 'link.js.map');
    writeFileSync(target, raw);
    symlinkSync(target, link);
    const linkRes = inspectSourceMapFile(link);
    expect(linkRes.valid).toBe(false);
    expect(linkRes.reason).toBe('symbolic-link');
  });
});
