import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newAnalysisProject } from '../src/core/project.js';
import { applyEdits } from '../src/core/edit.js';
import type { Recipe } from '../src/core/recipe.js';
import { DataTable, InMemoryDataTableStore } from '../src/core/data-table.js';
import { exportDataTablesContext } from '../src/core/prethink-export.js';
import { resolveRecipes } from '../src/recipes/all.js';
import { indexOfToIncludesRecipe } from '../src/recipes/indexof-to-includes.js';
import { booleanChecksNotInvertedRecipe } from '../src/recipes/boolean-checks-not-inverted.js';

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function applyRecipe(recipe: Recipe, code: string, file = '/src/a.ts') {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(file, code, { overwrite: true });
  const sites = recipe.analyse(sf);
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(code, safe), sites };
}

describe('Phase 6: rewrite-prethink context export & rewrite-static-analysis recipes', () => {
  it('T72: exports chunked DataTable CSVs and context.md outside the project and redacts secrets', () => {
    interface Row { file: string; detail: string }
    const table = new DataTable<Row>({
      name: 'nexus.prethink.endpoints',
      displayName: 'Service Endpoints',
      description: 'Discovered HTTP endpoints',
      columns: ['file', 'detail'],
    });
    const store = new InMemoryDataTableStore();
    const fakeToken = 'ghp_' + 'z'.repeat(36);
    for (let i = 0; i < 6; i++) {
      store.insertRow(table, { file: `src/route-${i}.ts`, detail: `GET /v1/items/${i} ${fakeToken}` });
    }

    const projDir = mkdtempSync(path.join(tmpdir(), 'nx-pt-proj-'));
    const outDir = mkdtempSync(path.join(tmpdir(), 'nx-pt-out-'));
    temps.push(projDir, outDir);

    expect(() => exportDataTablesContext(store, path.join(projDir, 'ctx'), { projectDirs: [projDir] })).toThrow();

    const exported = exportDataTablesContext(store, outDir, {
      projectDirs: [projDir],
      maxBytesPerFile: 180,
    });
    expect(exported.files.length).toBeGreaterThanOrEqual(2);
    expect(existsSync(path.join(outDir, 'context.md'))).toBe(true);
    const md = readFileSync(path.join(outDir, 'context.md'), 'utf8');
    expect(md).toContain('nexus.prethink.endpoints');
    for (const f of exported.files) {
      const content = readFileSync(path.join(outDir, f), 'utf8');
      expect(content.startsWith('file,detail\n')).toBe(true);
      expect(content).not.toContain(fakeToken);
    }
  });

  it('T73: converts literal-receiver .indexOf() comparisons to .includes() and marks unknown receivers REVIEW', () => {
    const before = [
      "const a = 'hello'.indexOf('e') !== -1;",
      'const b = [1, 2, 3].indexOf(2) === -1;',
      'const c = "abc".indexOf("b") >= 0;',
      'const d = unknownList.indexOf(1) !== -1;',
    ].join('\n');

    const { after, sites } = applyRecipe(indexOfToIncludesRecipe, before);
    expect(sites.filter((s) => s.confidence === 'SAFE')).toHaveLength(3);
    expect(sites.filter((s) => s.confidence === 'REVIEW')).toHaveLength(1);
    expect(after).toBe([
      "const a = 'hello'.includes('e');",
      'const b = ![1, 2, 3].includes(2);',
      'const c = "abc".includes("b");',
      'const d = unknownList.indexOf(1) !== -1;',
    ].join('\n'));
    expect(applyRecipe(indexOfToIncludesRecipe, after).after.split('\n').slice(0, 3)).toEqual(
      after.split('\n').slice(0, 3),
    );
  });

  it('T74: simplifies inverted equality checks !(a === b) -> a !== b and leaves !(a < b) alone', () => {
    const before = [
      'const a = !(x === y);',
      'const b = !(x !== y);',
      'const c = !(x < y);',
    ].join('\n');

    const { after, sites } = applyRecipe(booleanChecksNotInvertedRecipe, before);
    expect(sites).toHaveLength(2);
    expect(after).toBe([
      'const a = x !== y;',
      'const b = x === y;',
      'const c = !(x < y);',
    ].join('\n'));
    expect(applyRecipe(booleanChecksNotInvertedRecipe, after).after).toBe(after);
  });

  it('registers both Phase 6 recipes in OPT_IN_RECIPES', () => {
    const resolved = resolveRecipes(['nexus.indexof-to-includes', 'nexus.boolean-checks-not-inverted']);
    expect(resolved.config).toEqual([]);
    expect(resolved.code).toHaveLength(2);
  });
});
