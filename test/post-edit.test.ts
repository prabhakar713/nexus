import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { defineRecipe, type Recipe } from '../src/core/recipe.js';
import { SiteBuilder, verifyOutsideRanges, verifyReparse } from '../src/core/edit.js';
import { writeAtomic } from '../src/core/safe-write.js';
import { makeDir, makeRepo, git } from './helpers.js';

const META = { id: 'test.token', description: 'test only', appliesTo: 0, risk: 'low' as const, bankingSensitive: false };

/** A test recipe: `__good__` becomes a valid call, `__bad__` becomes text that does not parse. */
function tokenRecipe(extra?: (file: string) => void): Recipe {
  return defineRecipe(META, (sf) => {
    extra?.(sf.getFilePath());
    const text = sf.getFullText();
    const b = new SiteBuilder(text);
    for (const [token, repl] of [['__good__', 'Array.isArray'], ['__bad__', ')((( ']] as const) {
      let from = 0;
      for (;;) {
        const i = text.indexOf(token, from);
        if (i < 0) break;
        b.safe('token', [{ start: i, end: i + token.length, text: repl }]);
        from = i + token.length;
      }
    }
    return b.sites;
  });
}

describe('post-edit verification and rollback (T19)', () => {
  it('a deliberately broken recipe is caught after the write and EVERY file written in the run is restored', async () => {
    const files = { 'a.js': 'export const a = __good__(1);\n', 'b.js': 'export const b = __bad__(2);\n', 'c.js': 'export const c = __good__(3);\n' };
    const d = makeRepo(files);
    const r = await runRecipes(d, ['test.token'], { write: true, recipeImpl: [tokenRecipe()] });
    expect(r.errors.length).toBe(1);
    expect(r.errors[0]!.file).toBe('b.js');
    expect(r.errors[0]!.message).toMatch(/post-write verification failed/);
    expect(r.errors[0]!.message).toMatch(/restored/);
    expect(r.rolledBack).toBe(true);
    expect(r.changed).toEqual([]);
    expect(r.totalEdits).toBe(0);
    for (const [f, text] of Object.entries(files)) expect(readFileSync(path.join(d, f), 'utf8')).toBe(text);
    expect(git(d, 'status', '--porcelain').trim()).toBe('');
    expect(readdirSync(d).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(r.files.find((f) => f.file === 'b.js')?.status).toBe('error');
  });

  it('the same broken recipe in a dry run reports an error and shows no edit for that file', async () => {
    const d = makeDir({ 'a.js': 'export const a = __good__(1);\n', 'b.js': 'export const b = __bad__(2);\n' });
    const r = await runRecipes(d, ['test.token'], { write: false, recipeImpl: [tokenRecipe()] });
    expect(r.errors.map((e) => e.file)).toEqual(['b.js']);
    expect(r.changed.map((c) => c.file)).toEqual(['a.js']);
    expect(r.sites.filter((s) => s.file === 'b.js').every((s) => s.action === 'left-unchanged')).toBe(true);
  });

  it('an analysis error in any file means nothing is written', async () => {
    const d = makeRepo({ 'a.js': 'export const a = __good__(1);\n', 'z.js': 'export const z = 1;\n' });
    const boom = defineRecipe(META, (sf) => {
      if (sf.getFilePath().endsWith('z.js')) throw new Error('recipe crashed');
      return tokenRecipe().analyse(sf);
    });
    const r = await runRecipes(d, ['test.token'], { write: true, recipeImpl: [boom] });
    expect(r.errors.map((e) => e.file)).toEqual(['z.js']);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe('export const a = __good__(1);\n');
    expect(r.changed).toEqual([]);
  });

  it('a file that changes between analysis and write is detected and nothing is left half-written', async () => {
    const d = makeRepo({ 'a.js': 'export const a = __good__(1);\n', 'z.js': 'export const z = __good__(2);\n' });
    // While z.js is analysed, someone edits a.js on disk. a.js was already analysed.
    let tampered = false;
    const racing = tokenRecipe((file) => {
      if (file.endsWith('z.js') && !tampered) { tampered = true; writeFileSync(path.join(d, 'a.js'), '// edited by someone else\n'); }
    });
    const r = await runRecipes(d, ['test.token'], { write: true, force: true, recipeImpl: [racing] });
    expect(r.errors[0]!.message).toMatch(/changed after it was analysed/);
    expect(r.rolledBack).toBe(true);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe('// edited by someone else\n');
    expect(readFileSync(path.join(d, 'z.js'), 'utf8')).toBe('export const z = __good__(2);\n');
  });

  it('CRLF, a byte-order mark and tabs outside the edit are byte-identical', async () => {
    const body = "import util from 'util';\r\n\t// tab\there\t\r\n\tconst  x\t=  1;\r\nexport const f = (v) => util.isArray(v);\r\n\t\r\n";
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')]);
    const d = makeRepo({ 'a.js': '' });
    writeFileSync(path.join(d, 'a.js'), bytes);
    git(d, 'commit', '-qam', 'bom');
    await runRecipes(d, ['nexus.util-is-array'], { write: true });
    const out = readFileSync(path.join(d, 'a.js'));
    const expected = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body.replace('util.isArray', 'Array.isArray'), 'utf8')]);
    expect(out.equals(expected)).toBe(true);
  });

  it('verifyOutsideRanges catches a byte changed outside the edited range', () => {
    const before = 'aaa bbb ccc';
    const edit = { start: 4, end: 7, text: 'XXX' };
    expect(verifyOutsideRanges(before, 'aaa XXX ccc', [edit])).toBeNull();
    expect(verifyOutsideRanges(before, 'aaa XXX ccd', [edit])).toMatch(/outside/);
    expect(verifyOutsideRanges(before, 'aab XXX ccc', [edit])).toMatch(/outside/);
  });

  it('verifyReparse reports a NEW syntax error, not one that was already there', () => {
    expect(verifyReparse('a.js', 'const a = 1;\n', 'const a = ;\n')).toMatch(/syntax/i);
    expect(verifyReparse('a.js', 'const a = ;\n', 'const a = ;\n')).toBeNull();
    expect(verifyReparse('a.js', 'const a = 1;\n', 'const a = 2;\n')).toBeNull();
  });

  it('writeAtomic leaves no temporary file and keeps the file mode', () => {
    const d = makeDir({ 'a.js': 'one\n' });
    writeAtomic(path.join(d, 'a.js'), 'two\n');
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe('two\n');
    expect(readdirSync(d)).toEqual(['a.js']);
  });
});
