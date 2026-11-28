import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runRecipes } from '../src/core/runner.js';
import { applyPlan, ApplyRefused } from '../src/core/apply.js';
import { parsePlan } from '../src/core/plan.js';
import { defineConfigRecipe, type ConfigRecipe } from '../src/recipes/config/index.js';
import { CONFIG_RECIPES } from '../src/recipes/config/index.js';
import { makeRepo, makeDir, git } from './helpers.js';

const SECRET = 'sk_live_FAKE_SECRET_9f8e7d6c';
const CFG = CONFIG_RECIPES.map((r) => r.id);

const PKG = '{\n  "name": "svc",\n  "engines": {\n    "node": ">=18"\n  },\n  "scripts": {\n    "start": "node --experimental-modules --harmony-weak-refs server.js"\n  },\n  "exports": {\n    "./lib/": "./src/lib/"\n  }\n}\n';
const DOCKER = `FROM node:18-alpine\nENV API_TOKEN=${SECRET}\nCMD ["node", "--trace-atomics-wait", "server.js"]\n`;
const WF = 'name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 18\n';
const SERVICE: Record<string, string> = {
  'Dockerfile': DOCKER,
  '.nvmrc': '18\n',
  'package.json': PKG,
  '.github/workflows/ci.yml': WF,
  'docker-compose.yml': 'services:\n  a:\n    image: node:20\n',
  'node_modules/dep/Dockerfile': 'FROM node:10\n',
  'dist/Dockerfile': 'FROM node:10\n',
  'src/index.js': "const util = require('util');\nconsole.log(util.isArray([]));\n",
};

const AFTER: Record<string, string> = {
  'Dockerfile': DOCKER.replace('node:18-alpine', 'node:24-alpine').replace(' "--trace-atomics-wait",', ''),
  '.nvmrc': '24\n',
  'package.json': PKG.replace('">=18"', '">=24"').replace('--experimental-modules --harmony-weak-refs ', '').replace('"./lib/": "./src/lib/"', '"./lib/*": "./src/lib/*"'),
  '.github/workflows/ci.yml': WF.replace('node-version: 18', 'node-version: 24'),
  'docker-compose.yml': 'services:\n  a:\n    image: node:24\n',
};
const read = (d: string, f: string) => readFileSync(path.join(d, f), 'utf8');

describe('T36: config recipes through the runner (same guards as code recipes)', () => {
  it('dry run is the default: it reports per-file status, sites and changes, writes nothing, leaves the tree clean', async () => {
    const d = makeRepo(SERVICE);
    const r = await runRecipes(d, CFG, { write: false });
    expect(r.mode).toBe('dry-run');
    expect(r.errors).toEqual([]);
    expect(r.changed.map((c) => c.file).sort()).toEqual(['.github/workflows/ci.yml', '.nvmrc', 'Dockerfile', 'docker-compose.yml', 'package.json']);
    expect(r.files.map((f) => f.file).sort()).toEqual(['.github/workflows/ci.yml', '.nvmrc', 'Dockerfile', 'docker-compose.yml', 'package.json']); // no source file, no node_modules, no dist
    expect(r.files.every((f) => f.status === 'ok')).toBe(true);
    expect(r.filesScanned).toBe(5);
    expect(r.sites.length).toBeGreaterThanOrEqual(8);
    expect(r.sites.every((s) => s.recipe.startsWith('nexus.cfg.') && s.file && s.startLine >= 1)).toBe(true);
    expect(r.totalEdits).toBe(r.changed.reduce((n, c) => n + c.edits, 0));
    for (const f of Object.keys(SERVICE)) expect(read(d, f)).toBe(SERVICE[f]);
    expect(git(d, 'status', '--porcelain')).toBe('');
  });

  it('--check reports whether anything would change and never writes', async () => {
    const d = makeRepo(SERVICE);
    expect((await runRecipes(d, CFG, { write: false, check: true })).check).toEqual({ wouldChange: true });
    expect((await runRecipes(makeRepo({ '.nvmrc': '24\n' }), CFG, { write: false, check: true })).check).toEqual({ wouldChange: false });
  });

  it('--write needs a clean git tree; it then changes every config file, byte for byte, and a second run changes nothing', async () => {
    const dirty = makeRepo(SERVICE);
    writeFileSync(path.join(dirty, 'wip.txt'), 'x');
    await expect(runRecipes(dirty, CFG, { write: true })).rejects.toThrow(/uncommitted/);
    expect(read(dirty, '.nvmrc')).toBe('18\n');
    await expect(runRecipes(makeDir(SERVICE), CFG, { write: true })).rejects.toThrow(/not a git repository/);

    const d = makeRepo(SERVICE);
    const r = await runRecipes(d, CFG, { write: true });
    expect(r.errors).toEqual([]);
    expect(r.rolledBack).toBeUndefined();
    for (const [f, text] of Object.entries(AFTER)) expect(read(d, f), f).toBe(text);
    expect(read(d, 'node_modules/dep/Dockerfile')).toBe('FROM node:10\n');
    expect(read(d, 'dist/Dockerfile')).toBe('FROM node:10\n');
    expect(read(d, 'src/index.js')).toBe(SERVICE['src/index.js']);
    expect(git(d, 'status', '--porcelain').split('\n').filter(Boolean).map((l) => l.slice(3)).sort()).toEqual(['.github/workflows/ci.yml', '.nvmrc', 'Dockerfile', 'docker-compose.yml', 'package.json']);
    git(d, 'commit', '-qam', 'bump');
    const again = await runRecipes(d, CFG, { write: false });
    expect(again.totalEdits).toBe(0);
    expect(again.changed).toEqual([]);
  });

  it('code and config ids may be mixed in one run', async () => {
    const d = makeRepo(SERVICE);
    const r = await runRecipes(d, ['nexus.util-is-array', 'nexus.cfg.node-version-file', 'nexus.cfg.engines-node'], { write: true });
    expect(r.errors).toEqual([]);
    expect(r.changed.map((c) => c.file).sort()).toEqual(['.nvmrc', 'package.json', 'src/index.js']);
    expect(read(d, 'src/index.js')).toContain('Array.isArray');
    expect(read(d, '.nvmrc')).toBe('24\n');
    expect(r.filesScanned).toBe(1 + 2); // one source file, .nvmrc and package.json
    expect(r.recipes).toEqual(['nexus.util-is-array', 'nexus.cfg.node-version-file', 'nexus.cfg.engines-node']);
  });

  it('an unknown id (code or config) is refused before anything runs', async () => {
    const d = makeRepo(SERVICE);
    await expect(runRecipes(d, ['nexus.cfg.nope'], { write: false })).rejects.toThrow(/Unknown recipe/);
    await expect(runRecipes(d, ['nexus.cfg.node-version-file', 'nexus.nope'], { write: true })).rejects.toThrow(/Unknown recipe/);
    expect(read(d, '.nvmrc')).toBe('18\n');
  });

  it('only SAFE sites are written; REVIEW sites are reported and the bytes stay', async () => {
    const files = { 'Dockerfile': 'FROM node:18@sha256:abc\nFROM node:16-bullseye\nFROM node:18\n', '.nvmrc': 'lts/*\n' };
    const d = makeRepo(files);
    const r = await runRecipes(d, CFG, { write: true });
    expect(read(d, 'Dockerfile')).toBe('FROM node:18@sha256:abc\nFROM node:16-bullseye\nFROM node:24\n');
    expect(read(d, '.nvmrc')).toBe('lts/*\n');
    expect(r.sites.filter((s) => s.confidence === 'REVIEW').map((s) => s.reason).sort()).toEqual(['digest-pinned', 'distro-or-alpine-version-suffix', 'floating-lts-alias']);
    expect(r.sites.filter((s) => s.confidence === 'REVIEW').every((s) => s.action === 'left-unchanged')).toBe(true);
  });

  it('the operator context (pin, stage, runtime) reaches the recipes and is validated', async () => {
    const files = { 'Dockerfile': 'FROM node:18.19.1\n', 'package.json': '{\n "engines": { "node": ">=18" }\n}\n', '.nvmrc': 'v16.20.2\n' };
    const d = makeRepo(files);
    const noPin = await runRecipes(d, CFG, { write: false });
    expect(noPin.sites.filter((s) => s.reason === 'exact-pin-needs-approved-version').length).toBe(2);
    expect(noPin.totalEdits).toBe(1); // engines only
    const withPin = await runRecipes(d, CFG, { write: false, context: { pin: '24.22.3' } });
    expect(withPin.totalEdits).toBe(3);
    const rung = await runRecipes(d, CFG, { write: false, context: { stage: 'rung', pin: '24.22.3' } });
    expect(rung.sites.some((s) => s.reason === 'stage-not-final')).toBe(true);
    expect(rung.changed.some((c) => c.file === 'package.json')).toBe(false);
    for (const bad of ['18.0.0', '24', 'latest', '25.1.0']) await expect(runRecipes(d, CFG, { write: false, context: { pin: bad } })).rejects.toThrow(/pin must be an exact/);
    await expect(runRecipes(d, CFG, { write: false, context: { stage: 'later' as never } })).rejects.toThrow(/stage/);
    await expect(runRecipes(d, CFG, { write: false, context: { effectiveNode: 'abc' } })).rejects.toThrow(/runtime/);
    const old = makeRepo({ 'package.json': '{\n  "exports": { "./a/": "./a/" }\n}\n' });
    expect((await runRecipes(old, CFG, { write: false, context: { effectiveNode: '12' } })).totalEdits).toBe(0);
    expect((await runRecipes(old, CFG, { write: false, context: { effectiveNode: '16' } })).totalEdits).toBe(1);
  });

  it('symbolic links (never listed), files over 2 MiB and files that are not UTF-8 are skipped and reported, not edited', async () => {
    const d = makeDir({ 'real/.nvmrc': '18\n', 'Dockerfile': 'FROM node:18\n' });
    symlinkSync(path.join(d, 'real', '.nvmrc'), path.join(d, '.nvmrc'));
    writeFileSync(path.join(d, 'big.Dockerfile'), 'FROM node:18\n' + '#'.repeat(2 * 1024 * 1024 + 10) + '\n');
    writeFileSync(path.join(d, 'bad.Dockerfile'), Buffer.concat([Buffer.from('FROM node:18\n# '), Buffer.from([0xff, 0xfe, 0x41]), Buffer.from('\n')]));
    const r = await runRecipes(d, ['nexus.cfg.node-version-file', 'nexus.cfg.container-node-tag'], { write: false });
    const status = Object.fromEntries(r.files.map((f) => [f.file, f.status + (f.reason ? ':' + f.reason : '')]));
    expect(status['.nvmrc']).toBeUndefined(); // a symbolic link is never listed, so never followed or rewritten
    expect(status['big.Dockerfile']).toBe('skipped:larger than 2 MiB');
    expect(status['bad.Dockerfile']).toBe('skipped:not valid UTF-8');
    expect(status['Dockerfile']).toBe('ok');
    expect(r.skipped.length).toBe(2);
    expect(r.changed.map((c) => c.file).sort()).toEqual(['real/.nvmrc', 'Dockerfile'].sort());
  });

  it('a byte-order mark and CRLF on disk survive a write', async () => {
    const d = makeRepo({ '.nvmrc': '\uFEFF# ci\r\n18\r\n', 'Dockerfile': 'FROM node:18\r\nCMD node --harmony-weak-refs x.js\r\n' });
    await runRecipes(d, CFG, { write: true });
    expect(readFileSync(path.join(d, '.nvmrc'))).toEqual(Buffer.from('\uFEFF# ci\r\n24\r\n', 'utf8'));
    expect(read(d, 'Dockerfile')).toBe('FROM node:24\r\nCMD node x.js\r\n');
  });

  it('reports use forward slashes even for nested paths (Windows-style paths are normalised)', async () => {
    const d = makeRepo({ 'svc/api/Dockerfile': 'FROM node:18\n', 'svc/api/.nvmrc': '18\n' });
    const r = await runRecipes(d, CFG, { write: false });
    expect(r.changed.map((c) => c.file).sort()).toEqual(['svc/api/.nvmrc', 'svc/api/Dockerfile']);
    expect(r.sites.every((s) => !s.file.includes('\\'))).toBe(true);
  });

  it('two config recipes on one file, and overlapping edits, are merged without clobbering', async () => {
    const d = makeRepo({ 'Dockerfile': 'FROM node:18\nCMD node --experimental-modules --trace-atomics-wait x.js\n' });
    const r = await runRecipes(d, ['nexus.cfg.container-node-tag', 'nexus.cfg.node-flags', 'nexus.cfg.node-flags-hygiene'], { write: true });
    expect(r.errors).toEqual([]);
    expect(read(d, 'Dockerfile')).toBe('FROM node:24\nCMD node x.js\n');
  });
});

describe('T36: no source text in any report or plan', () => {
  it('a fake secret next to every edited and reviewed construct appears in no report, site, error, file entry or plan', async () => {
    const files: Record<string, string> = {
      'Dockerfile': `FROM node:18\nENV NODE_OPTIONS="--openssl-legacy-provider" API_KEY=${SECRET}\nARG TOKEN=${SECRET}\nCMD node --harmony-weak-refs --token=${SECRET} server.js\nRUN echo ${SECRET}\n`,
      'package.json': `{\n  "name": "svc",\n  "engines": { "node": ">=18" },\n  "scripts": { "start": "node --harmony-weak-refs server.js --key=${SECRET}" },\n  "secret": "${SECRET}"\n}\n`,
      '.nvmrc': `# ${SECRET}\n18\n`,
      '.github/workflows/ci.yml': WF.replace('node-version: 18', `node-version: 18\n          token: ${SECRET}`),
      'docker-compose.yml': `services:\n  a:\n    image: node:20\n    environment:\n      KEY: ${SECRET}\n`,
    };
    const d = makeRepo(files);
    const planFile = path.join(mkdtempSync(path.join(tmpdir(), 'nx-t36-plan-')), 'plan.json');
    const r = await runRecipes(d, CFG, { write: false, planOut: planFile });
    expect(r.errors).toEqual([]);
    expect(r.totalEdits).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(JSON.stringify(r)).not.toContain('sk_live');
    const plan = readFileSync(planFile, 'utf8');
    expect(plan).not.toContain(SECRET);
    expect(plan).not.toContain('FROM node');
    expect(plan).not.toContain('--harmony');
    const w = await runRecipes(d, CFG, { write: true });
    expect(JSON.stringify(w)).not.toContain(SECRET);
    // a rolled-back run does not echo text either
    expect(w.errors).toEqual([]);
  });
});

describe('T36: plan and apply with config files', () => {
  const outside = () => path.join(mkdtempSync(path.join(tmpdir(), 'nx-t36-plan-')), 'plan.json');

  it('round trip: the plan names config files by path, hash and line; apply writes exactly what a dry run reported', async () => {
    const d = makeRepo(SERVICE);
    const planFile = outside();
    const dry = await runRecipes(d, CFG, { write: false, planOut: planFile });
    expect(dry.plan?.files).toBe(5);
    const plan = parsePlan(readFileSync(planFile, 'utf8'));
    expect(plan.recipes).toEqual(CFG);
    expect(plan.files.map((f) => f.file)).toEqual(['.github/workflows/ci.yml', '.nvmrc', 'Dockerfile', 'docker-compose.yml', 'package.json'].sort((a, b) => a.localeCompare(b)));
    expect(plan.files.every((f) => /^[0-9a-f]{64}$/.test(f.beforeSha256) && f.edits.every((e) => e.recipe.startsWith('nexus.cfg.') && e.confidence === 'SAFE'))).toBe(true);
    expect(plan.context).toBeUndefined();
    const applied = await applyPlan(d, planFile);
    expect(applied.errors).toEqual([]);
    expect(applied.changed.map((c) => c.file).sort()).toEqual(dry.changed.map((c) => c.file).sort());
    expect(applied.totalEdits).toBe(dry.totalEdits);
    for (const [f, text] of Object.entries(AFTER)) expect(read(d, f), f).toBe(text);
  });

  it('a plan made with a pin and a stage records them (operator facts only) and apply reproduces the run', async () => {
    const files = { 'Dockerfile': 'FROM node:18.19.1\n', '.nvmrc': 'v16.20.2\n', 'package.json': '{\n "engines": { "node": ">=18" }\n}\n' };
    const d = makeRepo(files);
    const planFile = outside();
    await runRecipes(d, CFG, { write: false, planOut: planFile, context: { pin: '24.22.3', stage: 'final' } });
    const plan = parsePlan(readFileSync(planFile, 'utf8'));
    expect(plan.context).toEqual({ pin: '24.22.3', stage: 'final' });
    const applied = await applyPlan(d, planFile);
    expect(applied.errors).toEqual([]);
    expect(read(d, 'Dockerfile')).toBe('FROM node:24.22.3\n');
    expect(read(d, '.nvmrc')).toBe('v24.22.3\n');
    expect(read(d, 'package.json')).toBe('{\n "engines": { "node": ">=24" }\n}\n');
  });

  it('a plan whose recorded context is edited is refused (digest) and a plan without the pin cannot be replayed with another one', async () => {
    const d = makeRepo({ 'Dockerfile': 'FROM node:18.19.1\n' });
    const planFile = outside();
    await runRecipes(d, CFG, { write: false, planOut: planFile, context: { pin: '24.22.3' } });
    const p = JSON.parse(readFileSync(planFile, 'utf8'));
    p.context.pin = '24.99.9';
    writeFileSync(planFile, JSON.stringify(p, null, 2));
    await expect(applyPlan(d, planFile)).rejects.toThrow(ApplyRefused);
    await expect(applyPlan(d, planFile)).rejects.toThrow(/digest/);
    expect(read(d, 'Dockerfile')).toBe('FROM node:18.19.1\n');
  });

  it('apply refuses when a config file changed after the plan, and when git HEAD moved', async () => {
    const d = makeRepo(SERVICE);
    const planFile = outside();
    await runRecipes(d, CFG, { write: false, planOut: planFile });
    writeFileSync(path.join(d, '.nvmrc'), '20\n');
    git(d, 'commit', '-qam', 'edit');
    await expect(applyPlan(d, planFile)).rejects.toThrow(/HEAD/);
    const d2 = makeRepo(SERVICE);
    const planFile2 = outside();
    await runRecipes(d2, CFG, { write: false, planOut: planFile2 });
    writeFileSync(path.join(d2, 'Dockerfile'), 'FROM node:20\n');
    await expect(applyPlan(d2, planFile2)).rejects.toThrow(/uncommitted|changed since/);
    git(d2, 'checkout', '--', 'Dockerfile');
    expect((await applyPlan(d2, planFile2)).errors).toEqual([]);
  });

  it('a plan of config recipes that do not exist in this build is refused', async () => {
    const d = makeRepo({ '.nvmrc': '18\n' });
    const planFile = outside();
    await runRecipes(d, ['nexus.cfg.node-version-file'], { write: false, planOut: planFile });
    const text = readFileSync(planFile, 'utf8').replace(/nexus\.cfg\.node-version-file/g, 'nexus.cfg.gone');
    writeFileSync(planFile, text);
    await expect(applyPlan(d, planFile)).rejects.toThrow(ApplyRefused);
  });

  it('a plan from before T36 (no context key) still parses and applies', async () => {
    const d = makeRepo({ 'src/a.js': "import util from 'util';\nexport const f = (v) => util.isArray(v);\n" });
    const planFile = outside();
    await runRecipes(d, ['nexus.util-is-array'], { write: false, planOut: planFile });
    const plan = parsePlan(readFileSync(planFile, 'utf8'));
    expect('context' in plan).toBe(false);
    expect((await applyPlan(d, planFile)).errors).toEqual([]);
  });
});

describe('T36: rollback with a deliberately broken config recipe', () => {
  /** Edits Dockerfile correctly and package.json into invalid JSON: the second write must undo the first. */
  const broken: ConfigRecipe = defineConfigRecipe({
    id: 'nexus.cfg.test-broken', description: 'a test recipe that breaks package.json on purpose', appliesTo: 24, risk: 'low', bankingSensitive: false,
    files: ['**/Dockerfile', '**/package.json'],
  }, (file) => {
    if (file.path === 'Dockerfile') return [{ confidence: 'SAFE', reason: 'ok', startLine: 1, endLine: 1, edits: [{ start: 10, end: 12, text: '24' }] }];
    if (file.path === 'package.json') return [{ confidence: 'SAFE', reason: 'breaks', startLine: 1, endLine: 1, edits: [{ start: 0, end: 1, text: '[' }] }];
    return [];
  });
  const files = { 'Dockerfile': 'FROM node:18\n', 'package.json': '{\n  "name": "x"\n}\n' };

  it('dry run: the broken edit is caught in memory (the file is an error, nothing is reported as changed)', async () => {
    const d = makeRepo(files);
    const r = await runRecipes(d, [broken.id], { write: false, configRecipeImpl: [broken] });
    expect(r.errors.map((e) => e.file)).toEqual(['package.json']);
    expect(r.errors[0]!.message).toMatch(/post-edit verification failed/);
    expect(r.files.find((f) => f.file === 'package.json')?.status).toBe('error');
    expect(read(d, 'package.json')).toBe(files['package.json']);
  });

  it('write: an error found before writing writes nothing; one found after writing restores every file written in the run', async () => {
    const d = makeRepo(files);
    const r = await runRecipes(d, [broken.id], { write: true, configRecipeImpl: [broken] });
    expect(r.rolledBack).toBe(true);
    expect(r.errors.length).toBe(1);
    expect(r.errors[0]!.file).toBe('package.json');
    expect(r.errors[0]!.message).toMatch(/post-write verification failed.*does not parse|post-write verification failed/);
    expect(r.errors[0]!.message).toMatch(/every file written in this run was restored/);
    expect(r.changed).toEqual([]);
    expect(r.totalEdits).toBe(0);
    expect(read(d, 'Dockerfile')).toBe(files['Dockerfile']);
    expect(read(d, 'package.json')).toBe(files['package.json']);
    expect(git(d, 'status', '--porcelain')).toBe('');
    expect(existsSync(path.join(d, '.package.json.nexus-0.tmp'))).toBe(false);
  });

  it('a file that changes between analysis and write is detected and every file already written is restored', async () => {
    const d = makeRepo({ 'a.Dockerfile': 'FROM node:18\n', 'b.Dockerfile': 'FROM node:18\n', 'c.Dockerfile': 'FROM node:18\n' });
    const sneaky: ConfigRecipe = defineConfigRecipe({ id: 'nexus.cfg.test-sneaky', description: 'x', appliesTo: 24, risk: 'low', bankingSensitive: false, files: ['**/*.Dockerfile'] }, (file) => {
      if (file.path === 'c.Dockerfile') writeFileSync(path.join(d, 'b.Dockerfile'), 'FROM node:20\n'); // a concurrent writer, after b was analysed
      return [{ confidence: 'SAFE' as const, reason: 'ok', startLine: 1, endLine: 1, edits: [{ start: 10, end: 12, text: '24' }] }];
    });
    const r = await runRecipes(d, [sneaky.id], { write: true, configRecipeImpl: [sneaky] });
    expect(r.rolledBack).toBe(true);
    expect(r.errors[0]!.file).toBe('b.Dockerfile');
    expect(r.errors[0]!.message).toMatch(/changed after it was analysed/);
    expect(read(d, 'a.Dockerfile')).toBe('FROM node:18\n'); // written first, then restored
    expect(read(d, 'b.Dockerfile')).toBe('FROM node:20\n'); // not ours: left as the other writer left it
    expect(read(d, 'c.Dockerfile')).toBe('FROM node:18\n');
  });
});
