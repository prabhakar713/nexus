import { describe, it, expect } from 'vitest';
import { DataTable, InMemoryDataTableStore } from '../src/core/data-table.js';
import type { Recipe } from '../src/core/recipe.js';
import { newAnalysisProject } from '../src/core/project.js';

interface SampleRow {
  file: string;
  api: string;
  note: string;
}

describe('Phase 1B: DataTable and ScanningRecipe hooks', () => {
  it('collects rows, exports JSON and safe CSV, and redacts secrets', () => {
    const table = new DataTable<SampleRow>({
      name: 'nexus.test.api-usage',
      displayName: 'API Usage',
      description: 'Test table',
      columns: ['file', 'api', 'note'],
    });
    const store = new InMemoryDataTableStore();
    const fakeToken = 'ghp_' + 'x'.repeat(36);

    store.insertRow(table, { file: 'src/a.js', api: 'util.isArray', note: `token=${fakeToken}` });
    store.insertRow(table, { file: 'src/b.js', api: '=CMD()', note: 'formula-check' });

    const rows = store.getRows<SampleRow>('nexus.test.api-usage');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.note).toContain('[redacted]');
    expect(rows[0]!.note).not.toContain(fakeToken);

    const csv = store.toCsv(table);
    expect(csv).toContain("'=CMD()");
    expect(csv).not.toContain(fakeToken);
  });

  it('supports optional two-phase ScanningRecipe hooks on Recipe', () => {
    interface Acc { files: string[] }
    const scanningRecipe: Recipe<Acc> = {
      id: 'nexus.test.scanning',
      description: 'Test scanning recipe',
      appliesTo: 24,
      risk: 'low',
      bankingSensitive: false,
      createAccumulator: () => ({ files: [] }),
      scan: (sf, _ctx, acc) => {
        acc.files.push(sf.getFilePath());
      },
      finish: (acc) => ({ scannedCount: acc.files.length }),
      analyse: () => [],
      apply: () => 0,
    };

    const project = newAnalysisProject();
    const sf = project.createSourceFile('/src/index.ts', 'export const a = 1;\n', { overwrite: true });
    const acc = scanningRecipe.createAccumulator!();
    scanningRecipe.scan!(sf, {}, acc);
    const summary = scanningRecipe.finish!(acc, {});
    expect(summary).toEqual({ scannedCount: 1 });
  });
});
