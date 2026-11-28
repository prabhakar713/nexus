import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { defineRecipe } from '../src/core/recipe.js';
import { SiteBuilder } from '../src/core/edit.js';
import { buildReport } from '../src/commands/report.js';
import { makeDir, makeRepo } from './helpers.js';

const SECRET = 'sk_live_FAKE_SECRET_987654';
const MIXED = [
  "import util from 'util';",
  `const token = '${SECRET}';`,
  'export const a = (v) => util.isArray(v);', // SAFE
  'util.isArray = () => false;', // REVIEW: an assignment target
  "const { isArray } = require('util');", // REVIEW: destructured require
  'export const c = isArray([]);',
  '',
].join('\n');

describe('recipes write only SAFE sites; REVIEW and UNPROVEN are reported and left unchanged (T16)', () => {
  it('rewrites the SAFE site, leaves every other site byte-for-byte, and reports each with a label', async () => {
    const d = makeRepo({ 'src/a.js': MIXED });
    const r = await runRecipes(d, ['nexus.util-is-array'], { write: true });
    const after = readFileSync(path.join(d, 'src/a.js'), 'utf8');
    expect(after).toBe(MIXED.replace('util.isArray(v)', 'Array.isArray(v)'));
    expect(r.changed).toEqual([{ file: 'src/a.js', edits: 1 }]);
    const bySafety = (c: string) => r.sites.filter((s) => s.confidence === c);
    expect(bySafety('SAFE').filter((s) => s.action === 'edit').length).toBeGreaterThanOrEqual(1);
    expect(bySafety('REVIEW').length).toBeGreaterThanOrEqual(1);
    expect(r.sites.filter((s) => s.confidence !== 'SAFE').every((s) => s.action === 'left-unchanged')).toBe(true);
    expect(r.confidenceCounts.SAFE).toBe(bySafety('SAFE').length);
    expect(r.confidenceCounts.REVIEW).toBe(bySafety('REVIEW').length);
    for (const s of r.sites) {
      expect(s.file).toBe('src/a.js');
      expect(s.startLine).toBeGreaterThanOrEqual(1);
      expect(Object.keys(s).sort()).toEqual(['action', 'confidence', 'endLine', 'file', 'reason', 'recipe', 'startLine']);
    }
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it('the dry run reports the same sites and writes nothing', async () => {
    const d = makeDir({ 'src/a.js': MIXED });
    const r = await runRecipes(d, ['nexus.util-is-array'], { write: false });
    expect(r.totalEdits).toBe(1);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(MIXED);
    expect(r.sites.some((s) => s.confidence === 'REVIEW' && s.action === 'left-unchanged')).toBe(true);
  });

  it('a file with only REVIEW sites is not changed and not listed as changed', async () => {
    const src = "const { isArray } = require('util');\nisArray([]);\n";
    const d = makeRepo({ 'a.js': src });
    const r = await runRecipes(d, ['nexus.util-is-array'], { write: true });
    expect(r.changed).toEqual([]);
    expect(r.totalEdits).toBe(0);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(src);
    expect(r.sites.length).toBeGreaterThan(0);
  });

  it('two recipes that touch the same range: the second site becomes REVIEW and is not applied', async () => {
    const META = { description: 't', appliesTo: 0, risk: 'low' as const, bankingSensitive: false };
    const swap = (id: string, to: string) => defineRecipe({ ...META, id }, (sf) => { const b = new SiteBuilder(sf.getFullText()); b.safe('swap', [{ start: 0, end: 5, text: to }]); return b.sites; });
    const d = makeRepo({ 'a.js': 'const a = 1;\n' });
    const r = await runRecipes(d, ['t.one', 't.two'], { write: true, recipeImpl: [swap('t.one', 'let  '), swap('t.two', 'var  ')] });
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe('let   a = 1;\n');
    expect(r.sites.map((s) => [s.recipe, s.confidence, s.reason, s.action])).toEqual([
      ['t.one', 'SAFE', 'swap', 'edit'],
      ['t.two', 'REVIEW', 'overlaps-another-edit', 'left-unchanged'],
    ]);
  });

  it('a cleanup (unused import removal) is skipped when a rewrite of the same recipe was dropped', async () => {
    const META = { description: 't', appliesTo: 0, risk: 'low' as const, bankingSensitive: false };
    const text = 'import a from "a";\nuse(a);\n';
    const blocker = defineRecipe({ ...META, id: 't.block' }, (sf) => { const b = new SiteBuilder(sf.getFullText()); b.safe('block', [{ start: 19, end: 22, text: 'use' }]); return b.sites; });
    const real = defineRecipe({ ...META, id: 't.real' }, (sf) => {
      const t = sf.getFullText();
      const b = new SiteBuilder(t);
      b.safe('rewrite', [{ start: 19, end: 22, text: 'x' }]); // overlaps the blocker, so it is dropped
      b.safe('remove-import', [{ start: 0, end: 19, text: '' }], { cleanup: true });
      return b.sites;
    });
    const d = makeRepo({ 'a.js': text });
    const r = await runRecipes(d, ['t.block', 't.real'], { write: true, recipeImpl: [blocker, real] });
    const out = readFileSync(path.join(d, 'a.js'), 'utf8');
    expect(out).toContain('import a from "a";'); // the import survives because its user was not rewritten
    expect(r.sites.find((s) => s.reason === 'cleanup-skipped')).toMatchObject({ recipe: 't.real', confidence: 'REVIEW', action: 'left-unchanged' });
  });

  it('the report register carries the confidence of each finding, and the markdown lists unproven sites', async () => {
    const d = makeDir({
      'package.json': '{}\n',
      'src/a.js': "const crypto = require('crypto');\ncrypto.createCipher('a','b');\nnew Buffer(2);\nconst m = require(process.argv[2]);\n",
    });
    const rep = await buildReport(d, 18, 24);
    expect(rep.register.map((x) => [x.ruleId, x.confidence]).sort()).toEqual([['NX-R001', 'SAFE'], ['NX-R012', 'REVIEW']]);
    expect(rep.detect.verdict).toBe('FINDINGS');
    expect(rep.detect.unproven.map((u) => u.reason)).toEqual(['dynamic-require']);
  });
});
