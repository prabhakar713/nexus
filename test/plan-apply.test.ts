import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { applyPlan, ApplyRefused } from '../src/core/apply.js';
import { parsePlan, planDigest, recipeSetHash } from '../src/core/plan.js';
import { main } from '../src/cli/index.js';
import { capture, makeRepo, git } from './helpers.js';

const SECRET = 'sk_live_FAKE_SECRET_123456';
const SRC = `import util from 'util';\nconst token = '${SECRET}';\nexport const f = (v) => util.isArray(v);\n`;
const FIXED = SRC.replace('util.isArray', 'Array.isArray');
const R = ['nexus.util-is-array'];

function planDir(): string { return mkdtempSync(path.join(tmpdir(), 'nx-plan-')); }
async function planned(files: Record<string, string> = { 'src/a.js': SRC, 'src/b.js': 'export const n = 1;\n' }) {
  const d = makeRepo(files);
  const planFile = path.join(planDir(), 'plan.json');
  const r = await runRecipes(d, R, { write: false, planOut: planFile });
  return { d, planFile, r };
}
const rewrite = (planFile: string, fn: (p: any) => void) => {
  const p = JSON.parse(readFileSync(planFile, 'utf8'));
  fn(p);
  writeFileSync(planFile, JSON.stringify(p, null, 2));
};

describe('run --plan-out (T18)', () => {
  it('writes a plan with hashes, lines, recipe ids, HEAD and a recipe-set hash, and no source text', async () => {
    const { d, planFile, r } = await planned();
    const text = readFileSync(planFile, 'utf8');
    const plan = parsePlan(text);
    expect(plan.git.head).toBe(git(d, 'rev-parse', 'HEAD').trim());
    expect(plan.recipes).toEqual(R);
    expect(plan.recipeSetHash).toBe(recipeSetHash(R));
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]!.file).toBe('src/a.js');
    expect(plan.files[0]!.edits).toEqual([{ recipe: 'nexus.util-is-array', startLine: 3, endLine: 3, confidence: 'SAFE' }]);
    expect(plan.files[0]!.beforeSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.files[0]!.afterSha256).not.toBe(plan.files[0]!.beforeSha256);
    expect(r.plan?.planDigest).toBe(plan.planDigest);
    // no source text, and the seeded fake secret appears nowhere
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('isArray');
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
  it('writes nothing to the project (a plan is made from a dry run)', async () => {
    const { d } = await planned();
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
    expect(git(d, 'status', '--porcelain').trim()).toBe('');
  });
  it('refuses a plan path inside the project, a dirty tree, a non-repository and --write', async () => {
    const d = makeRepo({ 'a.js': SRC });
    await expect(runRecipes(d, R, { write: false, planOut: path.join(d, 'plan.json') })).rejects.toThrow(/inside the project/);
    writeFileSync(path.join(d, 'wip.txt'), 'x');
    await expect(runRecipes(d, R, { write: false, planOut: path.join(planDir(), 'p.json') })).rejects.toThrow(/uncommitted/);
    await expect(runRecipes(d, R, { write: true, force: true, planOut: path.join(planDir(), 'p.json') })).rejects.toThrow(/--plan-out/);
  });
});

describe('apply (T18)', () => {
  it('success path: applies exactly the planned edits and the result matches the planned after-hash', async () => {
    const { d, planFile } = await planned();
    const r = await applyPlan(d, planFile);
    expect(r.errors).toEqual([]);
    expect(r.changed).toEqual([{ file: 'src/a.js', edits: 1 }]);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(FIXED);
    expect(git(d, 'status', '--porcelain').trim()).toBe('M src/a.js');
    expect(r.rollbackManifest).toBeTruthy();
    expect(existsSync(r.rollbackManifest!)).toBe(true);
  });
  it('refuses when git HEAD moved', async () => {
    const { d, planFile } = await planned();
    writeFileSync(path.join(d, 'src/b.js'), 'export const n = 2;\n');
    git(d, 'commit', '-qam', 'move head');
    await expect(applyPlan(d, planFile)).rejects.toThrow(/HEAD/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses on a dirty working tree', async () => {
    const { d, planFile } = await planned();
    writeFileSync(path.join(d, 'src/b.js'), 'export const n = 3;\n');
    await expect(applyPlan(d, planFile)).rejects.toThrow(/uncommitted/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses when a planned file no longer has its before-hash', async () => {
    const { d, planFile } = await planned();
    // Change the file, then commit it, then restore HEAD in the plan, so only the file hash can catch it.
    writeFileSync(path.join(d, 'src/a.js'), SRC + '// edited\n');
    git(d, 'commit', '-qam', 'edit');
    rewrite(planFile, (p) => { p.git.head = git(d, 'rev-parse', 'HEAD').trim(); p.planDigest = planDigest({ ...p, planDigest: undefined }); });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/changed since the plan/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC + '// edited\n');
  });
  it('refuses a planned file that is missing', async () => {
    const { d, planFile } = await planned();
    git(d, 'rm', '-q', 'src/a.js');
    git(d, 'commit', '-qm', 'rm');
    rewrite(planFile, (p) => { p.git.head = git(d, 'rev-parse', 'HEAD').trim(); p.planDigest = planDigest({ ...p, planDigest: undefined }); });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/missing/);
  });
  it('refuses a tampered plan (any edit to the file breaks the digest)', async () => {
    const { d, planFile } = await planned();
    rewrite(planFile, (p) => { p.files[0].edits[0].startLine = 1; });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/modified after it was written/);
    rewrite(planFile, (p) => { p.files[0].file = '../escape.js'; });
    await expect(applyPlan(d, planFile)).rejects.toThrow(ApplyRefused);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses a plan that is not valid JSON, not a plan, or unreadable', async () => {
    const { d, planFile } = await planned();
    writeFileSync(planFile, '{not json');
    await expect(applyPlan(d, planFile)).rejects.toThrow(/not valid JSON/);
    writeFileSync(planFile, '{"hello":1}');
    await expect(applyPlan(d, planFile)).rejects.toThrow(/not a NEXUS plan/);
    await expect(applyPlan(d, path.join(planDir(), 'none.json'))).rejects.toThrow(/cannot be read/);
  });
  it('refuses when the recipe set changed (a plan with a re-signed but different recipe set)', async () => {
    const { d, planFile } = await planned();
    rewrite(planFile, (p) => { p.recipes = ['nexus.util-is-array', 'nexus.slowbuffer']; p.planDigest = planDigest({ ...p, planDigest: undefined }); });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/recipe set hash/);
  });
  it('refuses a plan from another NEXUS version', async () => {
    const { d, planFile } = await planned();
    rewrite(planFile, (p) => { p.nexusVersion = '9.9.9'; p.planDigest = planDigest({ ...p, planDigest: undefined }); });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/9\.9\.9/);
  });
  it('refuses when the recomputed edit set differs from the plan', async () => {
    const { d, planFile } = await planned();
    // A consistent, correctly hashed plan whose edit list is wrong (an extra edit): only the recompute can catch it.
    rewrite(planFile, (p) => { p.files[0].edits.push({ recipe: 'nexus.util-is-array', startLine: 2, endLine: 2, confidence: 'SAFE' }); p.planDigest = planDigest({ ...p, planDigest: undefined }); });
    await expect(applyPlan(d, planFile)).rejects.toThrow(/differ from the plan/);
    expect(readFileSync(path.join(d, 'src/a.js'), 'utf8')).toBe(SRC);
  });
  it('refuses a plan file inside the project', async () => {
    const { d, planFile } = await planned();
    const inside = path.join(d, 'plan.json');
    writeFileSync(inside, readFileSync(planFile));
    await expect(applyPlan(d, inside)).rejects.toThrow(/inside the project/);
  });
});

describe('CLI: --check, --plan-out and apply (T18, T20)', () => {
  it('run --check exits 1 when edits would be made, 0 when none, and never writes', async () => {
    const d = makeRepo({ 'a.js': SRC });
    const a = await capture(() => main(['node', 'nexus', 'run', d, '--recipe', ...R, '--check']));
    expect(a.code).toBe(1);
    expect(JSON.parse(a.out).check).toEqual({ wouldChange: true });
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(SRC);
    const clean = makeRepo({ 'a.js': 'export const a = 1;\n' });
    const b = await capture(() => main(['node', 'nexus', 'run', clean, '--recipe', ...R, '--check']));
    expect(b.code).toBe(0);
    expect(JSON.parse(b.out).check).toEqual({ wouldChange: false });
  });
  it('run --check --write is a usage error (2)', async () => {
    const d = makeRepo({ 'a.js': SRC });
    const r = await capture(() => main(['node', 'nexus', 'run', d, '--recipe', ...R, '--check', '--write']));
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--check/);
  });
  it('plan-out then apply through the CLI; a refused apply exits 2 and writes nothing', async () => {
    const d = makeRepo({ 'a.js': SRC });
    const planFile = path.join(planDir(), 'plan.json');
    const made = await capture(() => main(['node', 'nexus', 'run', d, '--recipe', ...R, '--plan-out', planFile]));
    expect(made.code).toBe(0);
    expect(JSON.parse(made.out).plan.planDigest).toMatch(/^[0-9a-f]{64}$/);
    rewrite(planFile, (p) => { p.files[0].afterSha256 = '0'.repeat(64); });
    const refused = await capture(() => main(['node', 'nexus', 'apply', d, '--plan', planFile]));
    expect(refused.code).toBe(2);
    expect(refused.err).toMatch(/Refusing to apply/);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(SRC);
    const again = path.join(planDir(), 'plan2.json');
    await capture(() => main(['node', 'nexus', 'run', d, '--recipe', ...R, '--plan-out', again]));
    const ok = await capture(() => main(['node', 'nexus', 'apply', d, '--plan', again]));
    expect(ok.code).toBe(0);
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe(FIXED);
    expect(ok.out).not.toContain(SECRET);
  });
  it('the digest is stable regardless of how the plan file is formatted', async () => {
    const { planFile } = await planned();
    const p = parsePlan(readFileSync(planFile, 'utf8'));
    const { planDigest: dg, ...body } = p;
    expect(planDigest(JSON.parse(JSON.stringify(body)))).toBe(dg);
  });
});
