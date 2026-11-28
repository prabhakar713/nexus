import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { selectRecipesForTransition } from '../src/recipes/all.js';
import { runRecipes } from '../src/core/runner.js';
import { writeCompareReport, writeReport } from '../src/commands/report.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Multi-version recipe selector & E2E Node 18 -> 24 migration', () => {
  it('selects and explains recipes across short and long version transitions', () => {
    const r14to16 = selectRecipesForTransition(14, 16);
    expect(r14to16.some((r) => r.id === 'nexus.create-require-from-path')).toBe(true);
    expect(r14to16.every((r) => r.reason.length > 0)).toBe(true);

    const r16to18 = selectRecipesForTransition(16, 18);
    expect(r16to18.some((r) => r.id === 'nexus.dns-lookup-numeric-family')).toBe(true);

    const r20to22 = selectRecipesForTransition(20, 22);
    expect(r20to22.some((r) => r.id === 'nexus.import-assertions-to-attributes')).toBe(true);

    const r22to24 = selectRecipesForTransition(22, 24);
    expect(r22to24.some((r) => r.id === 'nexus.fs-access-constants')).toBe(true);

    const r18to24 = selectRecipesForTransition(18, 24);
    expect(r18to24.some((r) => r.id === 'nexus.import-assertions-to-attributes')).toBe(true);
    expect(r18to24.some((r) => r.id === 'nexus.fs-access-constants')).toBe(true);
    expect(r18to24.some((r) => r.id === 'nexus.create-require-from-path')).toBe(false);
  });

  it('migrates a Node 18 TypeScript/Express service to Node 24 end-to-end with report & compare', async () => {
    const proj = mkdtempSync(path.join(tmpdir(), 'nexus-e2e-18-24-'));
    const evBefore = mkdtempSync(path.join(tmpdir(), 'nexus-ev-before-'));
    const evAfter = mkdtempSync(path.join(tmpdir(), 'nexus-ev-after-'));
    temps.push(proj, evBefore, evAfter);

    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({
      name: 'e2e-svc-18',
      version: '1.0.0',
      engines: { node: '>=18 <19' },
      dependencies: { express: '4.18.2' },
    }));
    writeFileSync(path.join(proj, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true },
      include: ['src/**/*.ts'],
    }));
    mkdirSync(path.join(proj, 'src'), { recursive: true });
    const appPath = path.join(proj, 'src', 'app.ts');
    writeFileSync(appPath, `import fs from 'node:fs';
import express from 'express';
import data from './cfg.json' assert { type: 'json' };

const app = express();
app.del('/old', (_req, res) => res.json(200, { data }));

export function check(p: string, msg: string): Buffer {
  fs.access(p, fs.F_OK, () => {});
  return new Buffer(msg);
}
`);
    writeFileSync(path.join(proj, 'src', 'cfg.json'), '{"ok":true}\n');

    await writeReport(proj, 18, 24, evBefore, 'all');

    const selected = selectRecipesForTransition(18, 24).map((r) => r.id);
    const run1 = await runRecipes(proj, selected, { write: true, force: true, typeAware: true });
    expect(run1.totalEdits).toBeGreaterThanOrEqual(4);

    const migrated = readFileSync(appPath, 'utf8');
    expect(migrated).toContain("with { type: 'json' }");
    expect(migrated).toContain("app.delete('/old'");
    expect(migrated).toContain('res.status(200).json({ data })');
    expect(migrated).toContain('fs.constants.F_OK');
    expect(migrated).toContain('return Buffer.from(msg);');

    // Idempotency check: second run makes 0 edits
    const run2 = await runRecipes(proj, selected, { write: false, typeAware: true });
    expect(run2.totalEdits).toBe(0);

    await writeReport(proj, 18, 24, evAfter, 'all');
    const cmpPath = writeCompareReport(path.join(evBefore, 'report.json'), path.join(evAfter, 'report.json'), evAfter);
    expect(existsSync(cmpPath)).toBe(true);
  });
});
