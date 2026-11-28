import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInDir } from '../src/detect/index.js';
import { runRecipes } from '../src/core/runner.js';
import { RECIPES } from '../src/recipes/index.js';
import { scanProject } from '../src/scanner/index.js';
import { bumpRuntime } from '../src/commands/bump-runtime.js';
import { makeDir } from './helpers.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures-services');
const MAJORS = [14, 16, 18, 20, 22];

/** The text of a fenced block with this info string inside section 0 of EXPECTED.md, as rows of cells. */
function block(md: string, info: string): string[][] {
  const section0 = md.slice(md.indexOf('## 0. Reconciled'), md.indexOf('## 1. Findings'));
  const m = new RegExp('```' + info + '\\n([\\s\\S]*?)```').exec(section0);
  if (!m) throw new Error(`no ${info} block in section 0`);
  return m[1]!.split('\n').slice(1).filter((l) => l.trim() !== '').map((l) => l.split(','));
}
const sorted = (rows: string[]) => [...rows].sort();

describe('synthetic service fixtures: EXPECTED.md numbers (T31)', () => {
  it('the five fixtures and their README are in the repository', () => {
    expect(readdirSync(ROOT).sort()).toEqual(['README.md', ...MAJORS.map((m) => `service-node${m}`)]);
    for (const m of MAJORS) expect(existsSync(path.join(ROOT, `service-node${m}`, 'EXPECTED.md'))).toBe(true);
  });

  for (const major of MAJORS) {
    const dir = path.join(ROOT, `service-node${major}`);
    const md = readFileSync(path.join(dir, 'EXPECTED.md'), 'utf8');

    describe(`service-node${major}`, () => {
      it('detect: the findings are exactly the reconciled set, with the stated severity counts and no errors', async () => {
        const r = await detectInDir(dir);
        expect(r.errors).toEqual([]);
        expect(sorted(r.findings.map((f) => `${f.file},${f.line},${f.ruleId}`))).toEqual(sorted(block(md, 'csv').map((c) => c.join(','))));
        const line = /Reconciled countsBySeverity: must-fix (\d+), requires-testing (\d+), verify (\d+), recommended (\d+) \(total (\d+)\)\./.exec(md);
        expect(line, 'counts line').not.toBeNull();
        expect(r.countsBySeverity).toEqual({ 'must-fix': Number(line![1]), 'requires-testing': Number(line![2]), verify: Number(line![3]), recommended: Number(line![4]) });
        expect(r.findings.length).toBe(Number(line![5]));
      });

      it('detect: unproven sites are exactly the stated ones (file and line only, no source text)', async () => {
        const r = await detectInDir(dir);
        expect(sorted(r.unproven.map((u) => `${u.file},${u.line},${u.reason}`))).toEqual(sorted(block(md, 'csv-unproven').map((c) => c.join(','))));
        expect(JSON.stringify(r)).not.toMatch(/synthetic-passphrase-not-real/);
      });

      it('recipes (dry run, every recipe): the sites are exactly the stated ones, and nothing is written', async () => {
        const before = readFileSync(path.join(dir, 'package.json'), 'utf8');
        const r = await runRecipes(dir, RECIPES.map((x) => x.id), { write: false });
        expect(r.errors).toEqual([]);
        expect(sorted(r.sites.map((s) => `${s.file},${s.startLine},${s.recipe},${s.confidence},${s.reason}`))).toEqual(sorted(block(md, 'csv-recipes').map((c) => c.join(','))));
        expect(readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(before);
      });

      it('scan: declared Node major, npm with a lockfile, no warnings', async () => {
        const s = await scanProject(dir);
        const majors = new Set(s.nodeVersions.map((v) => v.declared.match(/\d+/)?.[0]));
        expect([...majors]).toEqual([String(major)]);
        expect(s.packageManager).toBe('npm');
        expect(s.warnings).toEqual([]);
        expect(s.moduleType).toBe(major === 20 ? 'module' : null);
      });
    });
  }

  it('writing all safe recipes into a copy leaves the copy parseable and a second run changes nothing', async () => {
    for (const major of MAJORS) {
      const copy = makeDir({});
      cpSync(path.join(ROOT, `service-node${major}`), copy, { recursive: true });
      const ids = RECIPES.map((x) => x.id);
      const first = await runRecipes(copy, ids, { write: true, force: true });
      expect(first.errors, `service-node${major}`).toEqual([]);
      const second = await runRecipes(copy, ids, { write: false });
      expect(second.totalEdits, `service-node${major} second run`).toBe(0);
    }
  });

  it('the runtime config recipe: Dockerfile and .nvmrc move to 24; the range in engines and the CI matrix are left for a person (REVIEW); a second run changes nothing', async () => {
    for (const major of MAJORS) {
      const copy = makeDir({});
      cpSync(path.join(ROOT, `service-node${major}`), copy, { recursive: true });
      const dry = await bumpRuntime(copy, { write: false });
      expect(dry.errors).toEqual([]);
      expect(dry.totalEdits, `service-node${major}`).toBe(2); // Dockerfile and .nvmrc
      expect(dry.sites.filter((x) => x.confidence === 'REVIEW').map((x) => x.reason).sort(), `service-node${major}`).toEqual(['complex-range', 'expression', 'matrix-list']);
      const done = await bumpRuntime(copy, { write: true, force: true });
      expect(done.errors).toEqual([]);
      expect((await bumpRuntime(copy, { write: false })).totalEdits).toBe(0);
      const s = await scanProject(copy);
      const declared = Object.fromEntries(s.nodeVersions.map((v) => [v.kind, v.declared.match(/\d+/)?.[0]]));
      expect(declared.nvmrc).toBe('24');
      expect(declared.dockerfile).toBe('24');
      expect(declared.engines).toBe(String(major)); // not touched: the scanner now says the files disagree, which is true
      expect(s.warnings.some((w) => /different major versions/.test(w))).toBe(true);
    }
  });

  it('baseline on this Node (22 or newer): the smoke test fails for 14, 16, 18 and 20 and passes for 22 (the point of the fixtures)', () => {
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    if (nodeMajor < 22) return; // createCipher and import assert are only gone from 22 on
    const run = (major: number): number => {
      const dir = path.join(ROOT, `service-node${major}`);
      const file = readdirSync(path.join(dir, 'test')).find((f) => f.startsWith('smoke.'))!;
      try { execFileSync(process.execPath, [path.join('test', file)], { cwd: dir, stdio: 'ignore' }); return 0; } catch (e) { return (e as { status?: number }).status ?? 1; }
    };
    expect([14, 16, 18, 20].map(run).every((c) => c !== 0)).toBe(true);
    expect(run(22)).toBe(0);
  });
});
