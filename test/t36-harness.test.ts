import { describe, it, expect } from 'vitest';
import { defineConfigRecipe, CONFIG_RECIPES } from '../src/recipes/config/index.js';
import { applyEdits, verifyOutsideRanges, type Site } from '../src/core/edit.js';
import { safeEdits } from '../src/core/recipe.js';
import { allCaseFiles } from './catalogue-cases.js';
import { runConfigRecipe } from './config-recipe-harness.js';

const META = { id: 'bad.config', description: 'test', appliesTo: 0, risk: 'low' as const, bankingSensitive: false, files: ['**/x'] };
const make = (analyse: (text: string) => Site[]) => defineConfigRecipe(META, (f) => analyse(f.text));
const safe = (start: number, end: number, text: string, extra: Partial<Site> = {}): Site => ({ confidence: 'SAFE', reason: 'x', startLine: 1, endLine: 1, edits: [{ start, end, text }], ...extra });

describe('T36: the config harness rejects a bad config recipe (so a green run proves something)', () => {
  const run = (analyse: (text: string) => Site[], file = 'package.json', input = '{\n  "a": "1"\n}\n') => () => runConfigRecipe(make(analyse), file, input);
  it('an edit outside the lines its site reports', () => {
    expect(run(() => [safe(0, 0, ' ', { startLine: 2, endLine: 2 })])).toThrow(/outside the lines/);
  });
  it('a recipe that breaks JSON', () => {
    expect(run(() => [safe(0, 1, '[')])).toThrow(/no longer parses/);
  });
  it('a recipe that breaks YAML', () => {
    expect(run(() => [safe(0, 0, 'a: [\n')], 'x.yml', 'b: 1\n')).toThrow(/no longer parses|number of lines/);
  });
  it('a recipe that changes the number of lines', () => {
    expect(run(() => [safe(5, 6, '\n\n')], 'Dockerfile', 'FROM node:18\n')).toThrow(/no longer parses/);
  });
  it('a recipe that changes the Dockerfile instructions', () => {
    expect(run(() => [safe(0, 4, 'RUN ')], 'Dockerfile', 'FROM node:18\n')).toThrow(/no longer parses/);
  });
  it('a recipe that breaks an exec-form instruction', () => {
    expect(run(() => [safe(15, 16, '', { startLine: 2, endLine: 2 })], 'Dockerfile', 'FROM node:24\nCMD ["node", "x.js"]\n')).toThrow(/no longer parses|exec-form/);
  });
  it('a recipe that is not idempotent', () => {
    expect(run(() => [safe(0, 0, ' ')], 'x.txt', 'a\n')).toThrow(/not idempotent/);
  });
  it('a REVIEW site that carries an edit', () => {
    expect(run(() => [{ confidence: 'REVIEW', reason: 'x', startLine: 1, endLine: 1, edits: [{ start: 0, end: 1, text: 'x' }] }])).toThrow(/must not carry edits/);
  });
  it('a site with no reason', () => {
    expect(run(() => [safe(0, 0, '', { reason: '' })])).toThrow(/machine reason/);
  });
  it('a recipe that is not deterministic', () => {
    let n = 0;
    expect(run(() => [safe(0, 0, '', { reason: 'r' + n++ })], 'x.txt', 'a\n')).toThrow(/differ/);
  });
  it('overlapping edits', () => {
    expect(run(() => [safe(0, 2, 'ab'), safe(1, 3, 'cd')], 'x.txt', 'abcdef\n')).toThrow(/overlap/);
  });
});

describe('T36: robustness: no config recipe throws on any prefix of any case input, and its edits always apply cleanly', () => {
  const inputs: Array<{ file: string; text: string }> = [];
  for (const spec of allCaseFiles().filter((c) => c.recipeId.startsWith('nexus.cfg.'))) {
    for (const c of spec.cases) inputs.push({ file: c.file, text: c.input });
    for (const l of spec.lookalikes ?? []) inputs.push({ file: l.file, text: l.source });
  }
  const files = ['Dockerfile', 'Dockerfile.prod', 'a.Dockerfile', 'package.json', '.nvmrc', '.node-version', '.tool-versions', 'docker-compose.yml', '.gitlab-ci.yml', 'bitbucket-pipelines.yml', '.github/workflows/ci.yml', 'README.md', ''];
  it('every recipe, every prefix and every suffix of every case input, under every file name', () => {
    let calls = 0;
    for (const { file, text } of inputs) {
      const cuts = [...Array(text.length + 1).keys()];
      for (const cut of cuts) {
        for (const body of [text.slice(0, cut), text.slice(cut)]) {
          for (const recipe of CONFIG_RECIPES) {
            for (const name of [file, ...(cut % 7 === 0 ? files : [])]) {
              const sites = recipe.analyse({ path: name, text: body }, { pin: '24.22.3' });
              const edits = safeEdits(sites);
              const out = edits.length ? applyEdits(body, edits) : body;
              expect(verifyOutsideRanges(body, out, edits)).toBeNull();
              for (const s of sites) if (s.confidence !== 'SAFE') expect(s.edits).toEqual([]);
              calls++;
            }
          }
        }
      }
    }
    expect(calls).toBeGreaterThan(20000);
  });
  it('odd text: empty, only whitespace, NUL bytes, very long lines, mixed line endings, lone CR', () => {
    const odd = ['', '\n', '   \n\t\n', '\u0000\u0000', 'FROM '.repeat(2000), '{'.repeat(500), '[[[[', '"', '\r', '\r\r\n\n\r', 'nodejs '.repeat(500), 'a: &x\n  b: *x\n', '- - - -\n', '\uFEFF'];
    for (const body of odd) for (const recipe of CONFIG_RECIPES) for (const name of files) {
      const sites = recipe.analyse({ path: name, text: body });
      expect(safeEdits(sites).length === 0 || sites.some((s) => s.confidence === 'SAFE')).toBe(true);
    }
  });
});
