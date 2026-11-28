import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_RECIPES } from '../src/recipes/config/index.js';
import { allRecipeMetas, resolveRecipes } from '../src/recipes/all.js';
import { RECIPES } from '../src/recipes/index.js';
import type { RecipeContext } from '../src/core/recipe.js';
import { CONFIG_LOOKALIKES, configHarness, expectConfigLookalikeUntouched, runConfigRecipe } from './config-recipe-harness.js';

const PIN: RecipeContext = { pin: '24.22.3' };
const RUNG: RecipeContext = { stage: 'rung' };
const reasons = (r: { sites: Array<{ confidence: string; reason: string }> }, c?: string) => r.sites.filter((s) => !c || s.confidence === c).map((s) => s.reason);

describe('T36: the registry', () => {
  it('has eight config recipes with complete metadata and routing globs; the code list is unchanged', () => {
    expect(CONFIG_RECIPES.length).toBe(8);
    for (const r of CONFIG_RECIPES) {
      expect(r.id.startsWith('nexus.cfg.')).toBe(true);
      expect(r.description.length).toBeGreaterThan(40);
      expect(r.files.length).toBeGreaterThan(0);
      expect(typeof r.appliesTo).toBe('number');
      expect(['low', 'medium', 'high']).toContain(r.risk);
      expect(r.bankingSensitive).toBe(false);
    }
    expect(RECIPES.length).toBe(18); // 7 original + 6 (T34) + 5 (T35); a later batch changes this on purpose
    expect(RECIPES.some((r) => r.id.startsWith('nexus.cfg.'))).toBe(false);
  });
  it('allRecipeMetas lists code first, then config, with a kind', () => {
    const metas = allRecipeMetas();
    expect(metas.length).toBe(RECIPES.length + 8);
    expect(metas.filter((m) => m.kind === 'config').map((m) => m.id)).toEqual(CONFIG_RECIPES.map((r) => r.id));
    expect(metas.slice(0, RECIPES.length).every((m) => m.kind === 'code')).toBe(true);
    for (const m of metas) expect(Object.keys(m).sort()).toEqual(expect.arrayContaining(['appliesTo', 'bankingSensitive', 'description', 'id', 'kind', 'risk']));
  });
  it('resolveRecipes splits a mixed list and throws on an unknown id', () => {
    const r = resolveRecipes(['nexus.util-is-array', 'nexus.cfg.node-flags', 'nexus.slowbuffer']);
    expect(r.code.map((x) => x.id)).toEqual(['nexus.util-is-array', 'nexus.slowbuffer']);
    expect(r.config.map((x) => x.id)).toEqual(['nexus.cfg.node-flags']);
    expect(() => resolveRecipes(['nexus.cfg.nope'])).toThrow(/Unknown recipe/);
  });
  it('every config recipe has at least three lookalikes and no entry names a missing recipe', () => {
    for (const r of CONFIG_RECIPES) expect((CONFIG_LOOKALIKES[r.id] ?? []).length, `${r.id} needs lookalikes in test/t36-lookalikes.ts`).toBeGreaterThanOrEqual(3);
    for (const id of Object.keys(CONFIG_LOOKALIKES)) expect(CONFIG_RECIPES.some((r) => r.id === id), id).toBe(true);
  });
  for (const r of CONFIG_RECIPES) {
    for (const l of CONFIG_LOOKALIKES[r.id] ?? []) it(`${r.id}: lookalike untouched (${l.name})`, () => expectConfigLookalikeUntouched(r.id, l.file, l.source));
  }
  it('the recipe modules are scanned by the sandbox test (src/recipes/config exists and is walked)', () => {
    const dir = path.resolve(import.meta.dirname, '..', 'src', 'recipes', 'config');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of files) expect(readFileSync(path.join(dir, f), 'utf8')).not.toMatch(/from 'node:(fs|child_process|http|https|net)'/);
    expect(existsSync(path.join(dir, 'types.ts'))).toBe(true);
  });
});

describe('T36: container-node-tag (EXTEND deltas)', () => {
  const run = configHarness('nexus.cfg.container-node-tag');
  it('ARG default behind FROM node:${ARG}: plain, quoted, with the suffix in the default, with an exact tag and the pin', () => {
    expect(run('Dockerfile', 'ARG V=18\nFROM node:${V}-alpine\n').text).toBe('ARG V=24\nFROM node:${V}-alpine\n');
    expect(run('Dockerfile', 'ARG V="20"\nFROM node:$V\n').text).toBe('ARG V="24"\nFROM node:$V\n');
    expect(run('Dockerfile', 'ARG V=18-alpine\nFROM node:${V}\n').text).toBe('ARG V=24-alpine\nFROM node:${V}\n');
    expect(run('Dockerfile', 'ARG V=18.19.1\nFROM node:${V}-slim\n').text).toBe('ARG V=18.19.1\nFROM node:${V}-slim\n');
    expect(runConfigRecipe('nexus.cfg.container-node-tag', 'Dockerfile', 'ARG V=18.19.1\nFROM node:${V}-slim\n', { ctx: PIN }).text).toBe('ARG V=24.22.3\nFROM node:${V}-slim\n');
  });
  it('two stages sharing one ARG edit the default once', () => {
    const r = run('Dockerfile', 'ARG V=18\nFROM node:${V}-alpine AS a\nFROM node:${V}-alpine\n');
    expect(r.text).toBe('ARG V=24\nFROM node:${V}-alpine AS a\nFROM node:${V}-alpine\n');
    expect(r.edits).toBe(1);
  });
  it('an ARG that is used elsewhere, declared twice, declared after FROM, without a default, or whose use adds a distro suffix is REVIEW and unchanged', () => {
    const cases: Array<[string, string]> = [
      ['ARG V=18\nFROM node:${V}\nRUN echo ${V}\n', 'arg-used-elsewhere'],
      ['ARG V=18\nARG V=20\nFROM node:${V}\n', 'arg-declared-more-than-once'],
      ['FROM alpine\nARG V=18\nFROM node:${V}\n', 'arg-not-declared-before-first-from'],
      ['FROM node:${V}\n', 'arg-without-default-in-file'],
      ['ARG V=18\nFROM node:${V}-bullseye\n', 'distro-or-alpine-version-suffix'],
      ['ARG V=18\nFROM node:${V:-18}\n', 'variable-tag'],
      ['ARG V=18\nFROM node:${V}@sha256:abc\n', 'digest-pinned'],
      ['ARG V=18\nFROM registry.bank.local/base/node:${V}\n', 'private-registry-or-digest-image'],
      ['ARG V=18\nFROM node:${V}\nCOPY --from=node:${V} /a /b\n', 'arg-used-elsewhere'],
    ];
    for (const [src, why] of cases) {
      const r = run('Dockerfile', src);
      expect(r.text, src).toBe(src);
      expect(reasons(r, 'REVIEW'), src).toContain(why);
    }
  });
  it('an ARG already at 24 or a floating default is untouched', () => {
    for (const src of ['ARG V=24\nFROM node:${V}\n', 'ARG V=lts\nFROM node:${V}\n']) expect(run('Dockerfile', src).text).toBe(src);
  });
  it('COPY --from=node:<tag> is an image reference, other COPY forms are not', () => {
    expect(run('Dockerfile', 'FROM scratch\nCOPY --chown=1:1 --from=node:18-alpine /a /b\n').text).toBe('FROM scratch\nCOPY --chown=1:1 --from=node:24-alpine /a /b\n');
    const src = 'FROM scratch AS build\nCOPY --from=build /a /b\nCOPY . .\nCOPY --from=0 /x /y\n';
    expect(run('Dockerfile', src).text).toBe(src);
  });
  it('lowercase instructions, tabs, --platform and docker.io/library are read; a continuation line is never an instruction', () => {
    expect(run('Dockerfile', 'from --platform=$BUILDPLATFORM docker.io/library/node:18-slim as x\n').text).toBe('from --platform=$BUILDPLATFORM docker.io/library/node:24-slim as x\n');
    const src = 'FROM alpine\nRUN echo a \\\n    from node:18\n';
    expect(run('Dockerfile', src).text).toBe(src);
  });
  it('a backtick escape directive (Windows containers) moves the continuation character', () => {
    const src = '# escape=`\nFROM mcr.microsoft.com/windows/servercore\nRUN echo a `\nFROM node:18\n';
    expect(run('Dockerfile', src).text).toBe(src);
    expect(run('Dockerfile', '# escape=`\nFROM node:18\n').text).toBe('# escape=`\nFROM node:24\n');
  });
  it('an old LTS codename tag is REVIEW; lts, latest and alpine alone are not sites', () => {
    const r = run('Dockerfile', 'FROM node:hydrogen-alpine\nFROM node:iron\n');
    expect(reasons(r, 'REVIEW')).toEqual(['codename-tag', 'codename-tag']);
    for (const t of ['lts', 'latest', 'alpine', 'slim', 'current', 'lts-alpine']) expect(run('Dockerfile', `FROM node:${t}\n`).sites).toEqual([]);
  });
  it('Dockerfile.* and *.Dockerfile are Dockerfiles; docker-compose, GitLab CI and Bitbucket read image: with the yaml library', () => {
    expect(run('api/Dockerfile.prod', 'FROM node:16\n').text).toBe('FROM node:24\n');
    expect(run('x.Dockerfile', 'FROM node:16\n').text).toBe('FROM node:24\n');
    const compose = 'services:\n  api:\n    image: "node:18-alpine"   # base\n  web:\n    image: \'node:20\'\n  worker:\n    image: node:${NODE_VERSION:-18}\n  db:\n    image: postgres:14\n';
    const c = run('docker-compose.yml', compose);
    expect(c.text).toBe(compose.replace('"node:18-alpine"', '"node:24-alpine"').replace("'node:20'", "'node:24'"));
    expect(reasons(c, 'REVIEW')).toEqual(['variable-tag']);
    const gl = 'image: node:18\nstages: [a]\nbuild:\n  image:\n    name: node:16-slim\n    entrypoint: [""]\n  script: [npm ci]\nother:\n  image: registry.bank.local/ci/node:18\n';
    const g = run('.gitlab-ci.yml', gl);
    expect(g.text).toBe(gl.replace('image: node:18\n', 'image: node:24\n').replace('node:16-slim', 'node:24-slim'));
    expect(reasons(g, 'REVIEW')).toEqual(['private-registry-or-digest-image']);
    const bb = 'image: node:18\npipelines:\n  default:\n    - step:\n        image: node:20-alpine\n        script:\n          - npm ci\n';
    expect(run('bitbucket-pipelines.yml', bb).text).toBe(bb.replace('node:18', 'node:24').replace('node:20-alpine', 'node:24-alpine'));
  });
  it('invalid YAML, a multi-document file and an empty file are handled without throwing', () => {
    expect(run('docker-compose.yml', 'services: [unclosed\n').sites).toEqual([]);
    expect(run('docker-compose.yml', '').sites).toEqual([]);
    expect(run('docker-compose.yml', 'a:\n  image: node:18\n---\nb:\n  image: node:20\n').text).toBe('a:\n  image: node:24\n---\nb:\n  image: node:24\n');
  });
  it('CRLF, BOM and a Windows-style path', () => {
    expect(run('Dockerfile', 'ARG V=16\r\nFROM node:18\r\nFROM node:${V}\r\n').text).toBe('ARG V=24\r\nFROM node:24\r\nFROM node:${V}\r\n');
    expect(run('Dockerfile', '\uFEFFFROM node:18\n').text).toBe('\uFEFFFROM node:24\n');
    expect(run('ci\\Dockerfile.prod', 'FROM node:18\n').text).toBe('FROM node:24\n');
    expect(run('infra\\docker-compose.yml', 'services:\n  a:\n    image: node:18\n').text).toBe('services:\n  a:\n    image: node:24\n');
  });
  it('the target and the pin come from the context; a malformed pin is ignored (never invented)', () => {
    expect(runConfigRecipe('nexus.cfg.container-node-tag', 'Dockerfile', 'FROM node:18.19.1\n', { ctx: { pin: '25.0.0' } }).text).toBe('FROM node:18.19.1\n');
    expect(runConfigRecipe('nexus.cfg.container-node-tag', 'Dockerfile', 'FROM node:18.19.1\n', { ctx: { pin: 'latest' } }).text).toBe('FROM node:18.19.1\n');
    expect(runConfigRecipe('nexus.cfg.container-node-tag', 'Dockerfile', 'FROM node:16\n', { ctx: { target: 20 } }).text).toBe('FROM node:20\n');
  });
});

describe('T36: engines-node (EXTEND deltas)', () => {
  const pj = (v: string) => `{\n  "name": "svc",\n  "engines": {\n    "node": "${v}"\n  }\n}\n`;
  const run = configHarness('nexus.cfg.engines-node');
  it('the narrow forms give the same result as nexus bump-runtime', () => {
    const t: Array<[string, string]> = [['>=18', '>=24'], ['>=18.12.0', '>=24'], ['18', '24'], ['18.x', '24.x'], ['^18', '^24'], ['^18.2.0', '^24.0.0'], ['v20', '24']];
    for (const [a, b] of t) expect(run('package.json', pj(a)).text, a).toBe(pj(b));
  });
  it('|| alternations and bounded ranges wholly below 24 become >=24', () => {
    for (const v of ['^18 || ^20', '>=16 <21', '~18.19.0', '^14 || ^16 || ^18', '>=18 <22 || >=22 <24']) expect(run('package.json', pj(v)).text, v).toBe(pj('>=24'));
  });
  it('a range with an upper bound that reaches 24 is REVIEW (REVIEW rule)', () => {
    for (const v of ['>=18 <26', '^18 || ^24', '>=20 <25', '18 - 25']) {
      const r = run('package.json', pj(v));
      expect(r.text, v).toBe(pj(v));
      expect(reasons(r, 'REVIEW'), v).toEqual(['upper-bound-reaches-24']);
    }
  });
  it('a range with no lower bound, one that does not parse, an exact version: REVIEW, and the pin moves an exact version', () => {
    expect(reasons(run('package.json', pj('*')), 'REVIEW')).toEqual(['no-lower-bound']);
    expect(reasons(run('package.json', pj('<22')), 'REVIEW')).toEqual(['no-lower-bound']);
    expect(reasons(run('package.json', pj('node-ish')), 'REVIEW')).toEqual(['range-not-parseable']);
    expect(reasons(run('package.json', pj('18.19.0')), 'REVIEW')).toEqual(['exact-pin-needs-approved-version']);
    expect(runConfigRecipe('nexus.cfg.engines-node', 'package.json', pj('18.19.0'), { ctx: PIN }).text).toBe(pj('24.22.3'));
  });
  it('ranges already at 24 or newer are untouched', () => {
    for (const v of ['>=24', '^24', '24.x', '>=24.1.0 <26', '^24 || ^26']) expect(run('package.json', pj(v)).sites, v).toEqual([]);
  });
  it('only at the final stage: at a rung the would-be edit is REVIEW stage-not-final; a missing stage means final', () => {
    const r = runConfigRecipe('nexus.cfg.engines-node', 'package.json', pj('>=18'), { ctx: RUNG });
    expect(r.text).toBe(pj('>=18'));
    expect(reasons(r, 'REVIEW')).toEqual(['stage-not-final']);
    expect(runConfigRecipe('nexus.cfg.engines-node', 'package.json', pj('>=18'), { ctx: { stage: 'final' } }).text).toBe(pj('>=24'));
    expect(run('package.json', pj('>=18')).text).toBe(pj('>=24'));
  });
  it('keeps key order, comments-free JSON formatting, CRLF, tabs, a BOM and the other keys named engines or node', () => {
    const src = '\uFEFF{\r\n\t"scripts": { "node": "18" },\r\n\t"engines": { "npm": ">=8", "node": ">=16" },\r\n\t"volta": { "node": "16.20.2" }\r\n}\r\n';
    expect(run('package.json', src).text).toBe(src.replace('">=16"', '">=24"'));
  });
  it('duplicate keys, an escaped value, a non-string value and invalid JSON are not edited', () => {
    expect(reasons(run('package.json', '{\n "engines": { "node": ">=16", "node": ">=18" }\n}\n'), 'REVIEW')).toEqual(['engines-not-located']);
    expect(reasons(run('package.json', '{\n "engines": {"node": ">=1\\u0036"}\n}\n'), 'REVIEW')).toEqual(['engines-not-located']);
    expect(run('package.json', '{ "engines": { "node": 18 } }\n').sites.every((s) => s.confidence === 'REVIEW')).toBe(true);
    expect(run('package.json', '{ not json').sites).toEqual([]);
    expect(run('package.json', '{ "engines": { "node": ">=16", } }\n').sites).toEqual([]); // trailing comma is not JSON
  });
  it('a Windows-style path to package.json is recognised', () => {
    expect(run('packages\\api\\package.json', pj('>=18')).text).toBe(pj('>=24'));
    expect(run('packages/api/package.json.bak', pj('>=18')).sites).toEqual([]);
  });
});

describe('T36: node-version-file (EXTEND deltas)', () => {
  const run = configHarness('nexus.cfg.node-version-file');
  it('lts/<codename> of an older line moves to the target codename and keeps its case prefix', () => {
    for (const c of ['argon', 'fermium', 'gallium', 'hydrogen', 'iron', 'jod']) expect(run('.nvmrc', `lts/${c}\n`).text).toBe('lts/krypton\n');
    expect(run('.nvmrc', 'LTS/Hydrogen\n').text).toBe('LTS/krypton\n');
    expect(run('.nvmrc', 'lts/krypton\n').sites).toEqual([]);
  });
  it('lts/*, lts/-1 and unknown aliases are REVIEW; node, latest, stable are not sites', () => {
    expect(reasons(run('.nvmrc', 'lts/*\n'), 'REVIEW')).toEqual(['floating-lts-alias']);
    expect(reasons(run('.nvmrc', 'lts/-1\n'), 'REVIEW')).toEqual(['floating-lts-alias']);
    expect(reasons(run('.nvmrc', 'lts/nonsense\n'), 'REVIEW')).toEqual(['floating-or-unparseable']);
    expect(reasons(run('.nvmrc', 'banana\n'), 'REVIEW')).toEqual(['floating-or-unparseable']);
    for (const t of ['node', 'latest', 'stable', 'current']) expect(run('.nvmrc', `${t}\n`).sites).toEqual([]);
  });
  it('comment lines and blank lines before the version are skipped; a trailing comment is kept', () => {
    expect(run('.nvmrc', '# node for CI\n\n  # more\nv18 # old\n').text).toBe('# node for CI\n\n  # more\nv24 # old\n');
    expect(run('.nvmrc', '18 # keep this\n').text).toBe('24 # keep this\n');
    expect(run('.nvmrc', '# nothing here\n').sites).toEqual([]);
    expect(run('.nvmrc', '').sites).toEqual([]);
  });
  it('only the first significant line counts', () => {
    expect(run('.nvmrc', '18\n20\n').text).toBe('24\n20\n');
  });
  it('x-ranges keep their shape, exact versions need the pin and keep the v', () => {
    expect(run('.nvmrc', '18.x\n').text).toBe('24.x\n');
    expect(run('.nvmrc', 'v16.20.2\n').text).toBe('v16.20.2\n');
    expect(runConfigRecipe('nexus.cfg.node-version-file', '.nvmrc', 'v16.20.2\n', { ctx: PIN }).text).toBe('v24.22.3\n');
    expect(runConfigRecipe('nexus.cfg.node-version-file', '.node-version', '16.20\n', { ctx: PIN }).text).toBe('24.22.3\n');
  });
  it('CRLF, BOM, BOM+CRLF+comment, indentation, no final newline and a Windows-style path', () => {
    expect(run('.nvmrc', '18\r\n').text).toBe('24\r\n');
    expect(run('.nvmrc', '\uFEFF# c\r\n18\r\n').text).toBe('\uFEFF# c\r\n24\r\n');
    expect(run('.nvmrc', '  18  ').text).toBe('  24  ');
    expect(run('web\\.nvmrc', '18\n').text).toBe('24\n');
  });
  it('another target moves to that target and its codename', () => {
    expect(runConfigRecipe('nexus.cfg.node-version-file', '.nvmrc', '16\n', { ctx: { target: 20 } }).text).toBe('20\n');
    expect(runConfigRecipe('nexus.cfg.node-version-file', '.nvmrc', 'lts/gallium\n', { ctx: { target: 20 } }).text).toBe('lts/iron\n');
    expect(reasons(runConfigRecipe('nexus.cfg.node-version-file', '.nvmrc', 'lts/gallium\n', { ctx: { target: 23 } }), 'REVIEW')).toEqual(['lts-target-has-no-codename']);
  });
});

describe('T36: github-setup-node (EXTEND deltas)', () => {
  const run = configHarness('nexus.cfg.github-setup-node');
  const wf = (v: string, tail = '') => `name: ci\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${v}\n${tail}      - run: npm ci\n`;
  it('plain, single- and double-quoted literals; quoted x-ranges keep their shape', () => {
    expect(run('.github/workflows/ci.yml', wf('18')).text).toBe(wf('24'));
    expect(run('.github/workflows/ci.yml', wf("'18'")).text).toBe(wf("'24'"));
    expect(run('.github/workflows/ci.yaml', wf('"20.x"')).text).toBe(wf('"24.x"'));
    expect(run('.github/workflows/ci.yml', wf("'18.x' # old")).text).toBe(wf("'24.x' # old"));
  });
  it('lists, expressions, matrix lists, codename aliases and exact versions are REVIEW; node-version-file is untouched', () => {
    const t: Array<[string, string]> = [['[16, 18]', 'version-list-is-a-test-matrix'], ['${{ matrix.node }}', 'expression'], ["'${{ matrix.node }}'", 'expression'], ['lts/hydrogen', 'not-a-plain-version'], ['18.19.0', 'exact-pin-needs-approved-version'], ['18 - 20', 'not-a-plain-version'], ['lts/*', '']];
    for (const [v, why] of t) {
      const r = run('.github/workflows/ci.yml', wf(v));
      expect(r.text, v).toBe(wf(v));
      if (why) expect(reasons(r, 'REVIEW'), v).toEqual([why]); else expect(r.sites, v).toEqual([]);
    }
    const nvf = 'jobs:\n  b:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version-file: .nvmrc\n';
    expect(run('.github/workflows/ci.yml', nvf).sites).toEqual([]);
  });
  it('a block-sequence version list and a strategy matrix of old versions are REVIEW sites', () => {
    const block = 'jobs:\n  b:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version:\n            - 16\n            - 18\n';
    expect(reasons(run('.github/workflows/ci.yml', block), 'REVIEW')).toEqual(['version-list-is-a-test-matrix']);
    const matrix = 'jobs:\n  t:\n    strategy:\n      matrix:\n        node: [16, 18, 20]\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${{ matrix.node }}\n';
    const m = run('.github/workflows/ci.yml', matrix);
    expect(m.text).toBe(matrix);
    expect(reasons(m, 'REVIEW').sort()).toEqual(['expression', 'version-list-is-a-test-matrix']);
    const current = 'jobs:\n  t:\n    strategy:\n      matrix:\n        node-version: [24, 26]\n    steps:\n      - run: x\n';
    expect(run('.github/workflows/ci.yml', current).sites).toEqual([]);
  });
  it('several jobs, composite actions and every setup-node step are read', () => {
    const two = 'jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@v3\n        with: { node-version: 16 }\n  b:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n          cache: npm\n';
    expect(run('.github/workflows/ci.yml', two).text).toBe(two.replace('node-version: 16', 'node-version: 24').replace('node-version: 20', 'node-version: 24'));
    const composite = 'runs:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v4\n      with:\n        node-version: 18\n';
    expect(run('.github/actions/setup/action.yml', composite).text).toBe(composite.replace('18', '24'));
  });
  it('the pin moves an exact version; CRLF, BOM and a Windows-style path', () => {
    expect(runConfigRecipe('nexus.cfg.github-setup-node', '.github/workflows/ci.yml', wf('18.19.0'), { ctx: PIN }).text).toBe(wf('24.22.3'));
    expect(run('.github/workflows/ci.yml', wf('18').replace(/\n/g, '\r\n')).text).toBe(wf('24').replace(/\n/g, '\r\n'));
    expect(run('.github/workflows/ci.yml', '\uFEFF' + wf('18')).text).toBe('\uFEFF' + wf('24'));
    expect(run('.github\\workflows\\ci.yml', wf('18')).text).toBe(wf('24'));
  });
  it('invalid YAML is left alone', () => {
    expect(run('.github/workflows/ci.yml', 'jobs: [unclosed\n').sites).toEqual([]);
  });
});

describe('T36: exact-pin-files (EXTEND deltas)', () => {
  const run = configHarness('nexus.cfg.exact-pin-files');
  it('.tool-versions: a major literal becomes 24 like bump-runtime; an exact version needs the pin; a fallback list is REVIEW', () => {
    const src = 'python 3.11.4\nnodejs 18\nnode 20 # comment\nnodejs 18.19.0 system\ngolang 1.20\n';
    const r = run('.tool-versions', src);
    expect(r.text).toBe('python 3.11.4\nnodejs 24\nnode 24 # comment\nnodejs 18.19.0 system\ngolang 1.20\n');
    expect(reasons(r, 'REVIEW')).toEqual(['version-list']);
    expect(runConfigRecipe('nexus.cfg.exact-pin-files', '.tool-versions', 'nodejs 18.19.0\r\n', { ctx: PIN }).text).toBe('nodejs 24.22.3\r\n');
    expect(reasons(run('.tool-versions', 'nodejs 18.19.0\n'), 'REVIEW')).toEqual(['exact-pin-needs-approved-version']);
  });
  it('volta.node: exact version with the pin; without it REVIEW; non-exact REVIEW; npm and yarn pins untouched', () => {
    const v = (n: string) => `{\n  "name": "x",\n  "volta": { "node": "${n}", "npm": "10.2.0", "yarn": "1.22.19" }\n}\n`;
    expect(runConfigRecipe('nexus.cfg.exact-pin-files', 'package.json', v('18.19.0'), { ctx: PIN }).text).toBe(v('24.22.3'));
    expect(reasons(run('package.json', v('18.19.0')), 'REVIEW')).toEqual(['exact-pin-needs-approved-version']);
    expect(reasons(run('package.json', v('18')), 'REVIEW')).toEqual(['volta-needs-exact-version']);
    expect(run('package.json', v('24.22.3')).sites).toEqual([]);
    expect(run('package.json', '\uFEFF' + v('24.0.0')).sites).toEqual([]);
  });
  it('CRLF and a Windows-style path', () => {
    expect(runConfigRecipe('nexus.cfg.exact-pin-files', 'tools\\.tool-versions', 'nodejs 16.20.2\r\n', { ctx: PIN }).text).toBe('nodejs 24.22.3\r\n');
  });
});

describe('T36: exports-folder-mapping (deltas)', () => {
  const run = configHarness('nexus.cfg.exports-folder-mapping');
  it('rewrites several mappings in exports and imports, keeping layout; REVIEW for the other shapes', () => {
    const src = '{\r\n  "exports": {\r\n    "./a/": "./src/a/",\r\n    "./b/": ["./x/"],\r\n    "./c/": "src/c/",\r\n    "./d/": "./src/d/",\r\n    "./d/*": "./src/d/*"\r\n  },\r\n  "imports": {\r\n    "#u/": "./u/"\r\n  }\r\n}\r\n';
    const r = run('package.json', src);
    expect(r.text).toBe(src.replace('"./a/": "./src/a/"', '"./a/*": "./src/a/*"').replace('"#u/": "./u/"', '"#u/*": "./u/*"'));
    expect(reasons(r, 'REVIEW').sort()).toEqual(['conditional-or-array-target', 'pattern-already-present', 'target-not-a-relative-folder']);
  });
  it('is gated by the output floor: on a runtime that predates subpath patterns every SAFE site is REVIEW', () => {
    const src = '{\n  "exports": { "./a/": "./a/" }\n}\n';
    const old = runConfigRecipe('nexus.cfg.exports-folder-mapping', 'package.json', src, { ctx: { effectiveNode: '12.0.0' } });
    expect(old.text).toBe(src);
    expect(reasons(old, 'REVIEW')).toEqual(['output-floor-not-met']);
    expect(runConfigRecipe('nexus.cfg.exports-folder-mapping', 'package.json', src, { ctx: { effectiveNode: '14.0.0' } }).edits).toBe(1);
  });
  it('nested conditions, a root-level string export and invalid JSON are not touched', () => {
    for (const src of ['{\n  "exports": { "import": { "./x/": "./x/" } }\n}\n', '{\n  "exports": "./index.js"\n}\n', '{ nope']) expect(run('package.json', src).sites).toEqual([]);
  });
});

describe('T36: node-flags and node-flags-hygiene (deltas)', () => {
  const flags = configHarness('nexus.cfg.node-flags');
  const hygiene = configHarness('nexus.cfg.node-flags-hygiene');
  const script = (s: string) => `{\n  "scripts": {\n    "start": "${s}"\n  }\n}\n`;
  it('dead flags are removed only where node reads them: before the script, in NODE_OPTIONS, in exec form', () => {
    expect(flags('package.json', script('node --trace-atomics-wait --harmony-weak-refs server.js')).text).toBe(script('node server.js'));
    expect(flags('package.json', script('node server.js --harmony-weak-refs')).text).toBe(script('node server.js --harmony-weak-refs'));
    expect(flags('package.json', script('cross-env NODE_ENV=prod node --harmony-weak-refs -r ts-node/register server.js && echo ok')).text).toBe(script('cross-env NODE_ENV=prod node -r ts-node/register server.js && echo ok'));
    expect(flags('package.json', script('NODE_OPTIONS=\\"--max-old-space-size=4096 --harmony-weak-refs\\" node server.js')).text).toBe(script('NODE_OPTIONS=\\"--max-old-space-size=4096\\" node server.js'));
    expect(flags('package.json', script("NODE_OPTIONS='--harmony-weak-refs --max-old-space-size=4096' node server.js")).text).toBe(script("NODE_OPTIONS='--max-old-space-size=4096' node server.js"));
    expect(flags('package.json', script('node -r ./x.js --trace-atomics-wait y.js')).text).toBe(script('node -r ./x.js y.js'));
  });
  it('a flag that is the only content of a NODE_OPTIONS value is REVIEW (removal would empty it)', () => {
    const r = flags('package.json', script('NODE_OPTIONS=--harmony-weak-refs node server.js'));
    expect(r.text).toBe(script('NODE_OPTIONS=--harmony-weak-refs node server.js'));
    expect(reasons(r, 'REVIEW')).toEqual(['removal-empties-value']);
  });
  it('a flag at the end of a command (no script) is removed with its preceding space', () => {
    expect(flags('package.json', script('node --harmony-weak-refs')).text).toBe(script('node'));
    expect(flags('package.json', script('node --harmony-weak-refs --trace-atomics-wait')).text).toBe(script('node '));
  });
  it('exec form: first, middle and last elements, and adjacent removals, keep the array valid', () => {
    expect(flags('Dockerfile', 'FROM node:24\nCMD ["node", "--harmony-weak-refs", "--trace-atomics-wait", "server.js"]\n').text).toBe('FROM node:24\nCMD ["node", "server.js"]\n');
    expect(flags('Dockerfile', 'FROM node:24\nENTRYPOINT ["node","--harmony-weak-refs"]\n').text).toBe('FROM node:24\nENTRYPOINT ["node"]\n');
    expect(flags('Dockerfile', 'FROM node:24\nENTRYPOINT [ "node" , "--experimental-permission" , "x.js" ]\n').text).toBe('FROM node:24\nENTRYPOINT [ "node" , "--permission" , "x.js" ]\n');
    expect(flags('Dockerfile', 'FROM node:24\nCMD ["node","--experimental-permission","--harmony-weak-refs","x.js"]\n').text).toBe('FROM node:24\nCMD ["node","--permission","x.js"]\n');
    expect(flags('Dockerfile', 'FROM node:24\nCMD ["npm", "--harmony-weak-refs"]\n').text).toBe('FROM node:24\nCMD ["npm", "--harmony-weak-refs"]\n');
  });
  it('Dockerfile shell form, RUN options, ENV NODE_OPTIONS (both forms) and continuation lines', () => {
    expect(flags('Dockerfile', 'FROM node:24\nRUN --mount=type=cache,target=/x node --harmony-weak-refs build.js\n').text).toBe('FROM node:24\nRUN --mount=type=cache,target=/x node build.js\n');
    expect(flags('Dockerfile', 'FROM node:24\nENV NODE_OPTIONS="--max-old-space-size=512 --trace-atomics-wait"\n').text).toBe('FROM node:24\nENV NODE_OPTIONS="--max-old-space-size=512"\n');
    expect(reasons(flags('Dockerfile', 'FROM node:24\nENV NODE_OPTIONS --openssl-legacy-provider\n'), 'REVIEW')).toEqual(['flag-needs-a-decision:--openssl-legacy-provider']);
    const alone = 'FROM node:24\nCMD node \\\n  --harmony-weak-refs \\\n  app.js\n';
    expect(flags('Dockerfile', alone).text).toBe(alone); // removing it would leave an empty continuation line
    expect(reasons(flags('Dockerfile', alone), 'REVIEW')).toEqual(['removal-not-provable']);
    expect(flags('Dockerfile', 'FROM node:24\nCMD node --harmony-weak-refs \\\n  app.js\n').text).toBe('FROM node:24\nCMD node \\\n  app.js\n');
    expect(flags('Dockerfile', 'FROM node:24\r\nCMD node --harmony-weak-refs app.js\r\n').text).toBe('FROM node:24\r\nCMD node app.js\r\n');
  });
  it('the rename and the removals happen only at the final stage; at a rung they are REVIEW', () => {
    const src = script('node --experimental-permission --trace-atomics-wait x.js');
    const r = runConfigRecipe('nexus.cfg.node-flags', 'package.json', src, { ctx: RUNG });
    expect(r.text).toBe(src);
    expect(reasons(r, 'REVIEW')).toEqual(['stage-not-final', 'stage-not-final']);
    expect(runConfigRecipe('nexus.cfg.node-flags', 'package.json', src, { ctx: { stage: 'final' } }).text).toBe(script('node --permission x.js'));
  });
  it('flags that need a decision are REVIEW with the flag name (a fixed vocabulary, never source text)', () => {
    const r = flags('package.json', script('node --no-experimental-fetch --loader ts-node/esm --experimental-default-type=module app.js'));
    expect(r.edits).toBe(0);
    expect(reasons(r, 'REVIEW').sort()).toEqual(['flag-needs-a-decision:--experimental-default-type', 'flag-needs-a-decision:--loader', 'flag-needs-a-decision:--no-experimental-fetch']);
  });
  it('a quoted flag and a flag with a value are REVIEW, not edited', () => {
    expect(reasons(flags('Dockerfile', "FROM node:24\nCMD node '--harmony-weak-refs' app.js\n"), 'REVIEW')).toEqual(['flag-not-plain']);
  });
  it('hygiene: removes inert flags at the final stage only, one site per flag', () => {
    const src = script('node --experimental-modules --experimental-json-modules --experimental-fetch server.mjs');
    const r = hygiene('package.json', src);
    expect(r.text).toBe(script('node server.mjs'));
    expect(r.edits).toBe(3);
    const rung = runConfigRecipe('nexus.cfg.node-flags-hygiene', 'package.json', src, { ctx: RUNG });
    expect(rung.text).toBe(src);
    expect(rung.sites).toEqual([]);
  });
  it('hygiene: keeps flags still needed on 24, NODE_OPTIONS values and flags after the script', () => {
    for (const src of [script('node --experimental-vm-modules --experimental-wasm-modules x.js'), script('NODE_OPTIONS=--experimental-modules node x.js'), script('node x.js --experimental-fetch')]) expect(hygiene('package.json', src).text, src).toBe(src);
  });
  it('the two flag recipes together never edit the same range', () => {
    const src = script('node --experimental-modules --trace-atomics-wait --experimental-json-modules x.js');
    const a = flags('package.json', src);
    const b = hygiene('package.json', src);
    expect(a.edits).toBe(1);
    expect(b.edits).toBe(2);
  });
});
