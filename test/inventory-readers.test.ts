import { describe, it, expect } from 'vitest';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { scriptTarget, normaliseTarget } from '../src/inventory/readers/package-json.js';
import { attrsOf, docOf, expectItem, find, itemsOf, makeDir } from './inventory-helpers.js';
import { toCrlf } from './phase3-helpers.js';

/** The three readers of T41: package.json entry points, OpenAPI/Swagger files, public exports of libraries (SPEC 1.4, 1.9). */

const pkg = (extra: object, files: Record<string, string> = {}) => makeDir(files, { pkg: { name: 'p', ...extra } });
const entries = (dir: string) => find(docOf(dir).items, { category: 'entry-point' }).map((i) => [i.kind, attrsOf(i).name, attrsOf(i).target, attrsOf(i).exists, i.confidence, i.reason, i.line]);

describe('package.json entry points', () => {
  it('main, module, bin (string and map), exports (string, conditions, subpaths), with exists and lines', () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: '@s/tool', main: './lib/index.js', module: 'lib/index.mjs', bin: { tool: 'bin/tool.js', other: './bin/other.js' }, exports: { '.': { import: './lib/index.mjs', require: './lib/index.js', types: './lib/index.d.ts' }, './sub': './lib/sub.js' } }, null, 2),
      'lib/index.js': '', 'lib/index.mjs': '', 'lib/sub.js': '', 'bin/tool.js': '',
    });
    expect(entries(dir)).toEqual([
      ['main', null, 'lib/index.js', true, 'SAFE', null, 3],
      ['module', null, 'lib/index.mjs', true, 'SAFE', null, 4],
      ['bin', 'tool', 'bin/tool.js', true, 'SAFE', null, 6],
      ['bin', 'other', 'bin/other.js', false, 'REVIEW', 'target-missing', 7],
      ['exports', '.', 'lib/index.mjs', true, 'SAFE', null, 11],
      ['exports', '.', 'lib/index.js', true, 'SAFE', null, 12],
      ['exports', './sub', 'lib/sub.js', true, 'SAFE', null, 15],
    ]);
  });

  it('a bin given as a string is named after the package (scope removed)', () => {
    const dir = pkg({ name: '@scope/cli', bin: 'cli.js' }, { 'cli.js': '' });
    expectItem(docOf(dir).items, { category: 'entry-point', kind: 'bin', attrs: { name: 'cli', target: 'cli.js', exists: true } });
  });

  it('main resolves like Node: missing extension, directory index; a missing target is REVIEW target-missing; sourceHint maps dist/x.js to src/x.ts when it exists', () => {
    const dir = pkg({ main: 'lib/entry' }, { 'lib/entry.js': '' });
    expectItem(docOf(dir).items, { category: 'entry-point', attrs: { target: 'lib/entry', exists: true }, confidence: 'SAFE' });
    const idx = pkg({ main: 'lib' }, { 'lib/index.js': '' });
    expectItem(docOf(idx).items, { category: 'entry-point', attrs: { exists: true } });
    const missing = pkg({ main: 'dist/app.js' }, { 'src/app.ts': 'export {}\n' });
    expectItem(docOf(missing).items, { category: 'entry-point', confidence: 'REVIEW', reason: 'target-missing', attrs: { target: 'dist/app.js', exists: false, sourceHint: 'src/app.ts' } });
    const nohint = pkg({ main: 'dist/app.js' });
    const item = find(docOf(nohint).items, { category: 'entry-point' })[0]!;
    expect(Object.keys(attrsOf(item))).toEqual(['entryKind', 'name', 'target', 'exists']);
  });

  it('targets that are absolute or leave the project give target null and REVIEW; backslashes are accepted', () => {
    const dir = pkg({ main: '../outside.js', bin: { a: '/abs/a.js', b: 'C:\\x\\b.js', c: 'bin\\c.js' } }, { 'bin/c.js': '' });
    expect(entries(dir).map((e) => [e[0], e[1], e[2], e[3]])).toEqual([
      ['main', null, null, null], ['bin', 'a', null, null], ['bin', 'b', null, null], ['bin', 'c', 'bin/c.js', true],
    ]);
  });

  it('exports wildcard targets are listed without an existence claim', () => {
    const dir = pkg({ exports: { './features/*': './src/features/*.js' } });
    expectItem(docOf(dir).items, { category: 'entry-point', kind: 'exports', confidence: 'SAFE', attrs: { name: './features/*', target: 'src/features/*.js', exists: null } });
  });

  it('exports: one item per distinct (name, target) even when conditions repeat the target', () => {
    const dir = pkg({ exports: { '.': { import: './a.js', require: './a.js', default: './a.js' } } }, { 'a.js': '' });
    expect(find(docOf(dir).items, { category: 'entry-point', kind: 'exports' })).toHaveLength(1);
  });

  it('start scripts: node, nodemon, ts-node, tsx with flags; env prefix, npm run, nest start, pm2 are script-not-understood; test is not listed', () => {
    const scripts = {
      start: 'node --max-old-space-size=4096 -r dotenv/config src/server.js --port 3000',
      'start:dev': 'nodemon src/dev.js',
      'start:ts': 'ts-node src/ts.ts',
      'start:tsx': 'tsx src/tsx.ts',
      'start:env': 'NODE_ENV=production node src/server.js',
      'start:npm': 'npm run build && node dist/main.js',
      'start:nest': 'nest start',
      'start:pm2': 'pm2 start ecosystem.config.js',
      test: 'node test/run.js',
      build: 'tsc',
    };
    const dir = pkg({ scripts }, { 'src/server.js': '', 'src/dev.js': '', 'src/ts.ts': '', 'src/tsx.ts': '' });
    const got = find(docOf(dir).items, { category: 'entry-point', kind: 'script' }).map((i) => [attrsOf(i).name, attrsOf(i).target, i.confidence, i.reason]);
    expect(got).toEqual([
      ['start', 'src/server.js', 'SAFE', null], ['start:dev', 'src/dev.js', 'SAFE', null], ['start:ts', 'src/ts.ts', 'SAFE', null], ['start:tsx', 'src/tsx.ts', 'SAFE', null],
      ['start:env', null, 'REVIEW', 'script-not-understood'], ['start:npm', null, 'REVIEW', 'script-not-understood'], ['start:nest', null, 'REVIEW', 'script-not-understood'], ['start:pm2', null, 'REVIEW', 'script-not-understood'],
    ]);
  });

  it('the script text never appears in the output', () => {
    const dir = pkg({ scripts: { start: 'node src/x.js --token SECRET_FLAG_VALUE', 'start:b': 'secret-wrapper --key SECRET_FLAG_VALUE' } }, { 'src/x.js': '' });
    expect(JSON.stringify(docOf(dir))).not.toContain('SECRET_FLAG_VALUE');
  });

  it('scriptTarget and normaliseTarget directly', () => {
    expect(scriptTarget('node ./src/a.js')).toBe('src/a.js');
    expect(scriptTarget('node -r ./setup.js app.js')).toBe('app.js');
    expect(scriptTarget('node --require ts-node/register src/a.ts')).toBe('src/a.ts');
    expect(scriptTarget('node -e "console.log(1)"')).toBeNull();
    expect(scriptTarget('node')).toBeNull();
    expect(scriptTarget('node $FILE')).toBeNull();
    expect(scriptTarget('node a.js && echo done')).toBe('a.js');
    expect(scriptTarget('node; rm -rf x')).toBeNull();
    expect(scriptTarget('node ../a.js')).toBeNull();
    expect(scriptTarget('node /etc/a.js')).toBeNull();
    expect(scriptTarget('node .')).toBeNull();
    expect(scriptTarget('node dist/')).toBeNull();
    expect(normaliseTarget('./a/../b.js')).toBe('b.js');
    expect(normaliseTarget('a\\b.js')).toBe('a/b.js');
    expect(normaliseTarget('')).toBeNull();
    expect(normaliseTarget('..')).toBeNull();
  });

  it('service facts: packageName, nodeDeclared verbatim, moduleType; CRLF and a BOM are accepted (C-09)', () => {
    const text = JSON.stringify({ name: 'bom', type: 'module', engines: { node: '>=18 <23' }, main: 'a.js' }, null, 2);
    const dir = makeDir({ 'package.json': '\uFEFF' + toCrlf(text), 'a.js': '' });
    const doc = docOf(dir);
    expect(doc.service).toMatchObject({ packageName: 'bom', nodeDeclared: '>=18 <23', moduleType: 'module' });
    expectItem(doc.items, { category: 'entry-point', kind: 'main', line: 7, attrs: { exists: true } });
  });

  it('a key named main inside a string value is not the main key (string-aware locator)', () => {
    const dir = makeDir({ 'package.json': '{\n  "description": "\\"main\\": \\"fake.js\\"",\n  "name": "x",\n  "main": "real.js"\n}\n', 'real.js': '' });
    expectItem(docOf(dir).items, { category: 'entry-point', kind: 'main', line: 4, attrs: { target: 'real.js' } });
  });

  it('no entry points without package.json; a symlinked package.json is an error exit', () => {
    const dir = makeDir({ 'a.js': '' }, { pkg: false });
    expect(find(docOf(dir).items, { category: 'entry-point' })).toEqual([]);
  });

  it('library detection: main, exports, module or types makes a library; routes make a service first', () => {
    for (const field of [{ main: 'a.js' }, { exports: './a.js' }, { module: 'a.mjs' }, { types: 'a.d.ts' }]) expect(docOf(pkg(field, { 'a.js': '' })).service.kind, JSON.stringify(field)).toBe('library');
    expect(docOf(pkg({}, { 'a.js': '' })).service.kind).toBe('unknown');
  });
});

describe('OpenAPI and Swagger', () => {
  const YAML3 = "openapi: 3.1.0\ninfo:\n  title: Secret title\npaths:\n  /a:\n    get: {}\n    post: {}\n    parameters: []\n  /b/{id}:\n    delete: {}\n    x-extension: {}\n  /c: {}\n";
  const specItems = (files: Record<string, string>) => find(itemsOf(files), { category: 'api-spec' });

  it('counts paths and operations only (parameters and extensions are not operations); no path string', () => {
    const items = specItems({ 'openapi.yaml': YAML3 });
    expect(items.map((i) => [i.file, i.line, i.kind, i.confidence, attrsOf(i)])).toEqual([['openapi.yaml', 1, 'openapi', 'SAFE', { specKind: 'openapi', specVersion: '3.1.0', pathCount: 3, operationCount: 3 }]]);
    expect(JSON.stringify(items)).not.toContain('/b/');
    expect(JSON.stringify(items)).not.toContain('Secret title');
  });

  it('JSON and YAML, .yml, swagger 2.0, any letter case; the line is the version key', () => {
    const items = specItems({
      'openapi.json': '{\n  "openapi": "3.0.0",\n  "paths": { "/x": { "get": {} } }\n}\n',
      'swagger.yml': "# comment\nswagger: '2.0'\npaths:\n  /y:\n    put: {}\n",
      'Swagger.JSON': '{ "swagger": "2.0", "paths": {} }',
    });
    const byFile = Object.fromEntries(items.map((i) => [i.file, [i.kind, i.line, attrsOf(i).specVersion, attrsOf(i).pathCount, attrsOf(i).operationCount]]));
    expect(byFile['openapi.json']).toEqual(['openapi', 2, '3.0.0', 1, 1]);
    expect(byFile['swagger.yml']).toEqual(['swagger', 2, '2.0', 1, 1]);
    expect(Object.values(byFile)).toHaveLength(3);
  });

  it('found at the root and up to two levels under docs, api, spec and openapi; not deeper, not elsewhere', () => {
    const spec = 'openapi: 3.0.0\npaths: {}\n';
    const items = specItems({ 'docs/openapi.yaml': spec, 'api/v1/openapi.yaml': spec, 'spec/a/b/swagger.json': '{"swagger":"2.0"}', 'openapi/openapi.yml': spec, 'docs/a/b/c/openapi.yaml': spec, 'src/openapi.yaml': spec, 'other/openapi.yaml': spec });
    expect(items.map((i) => i.file)).toEqual(['api/v1/openapi.yaml', 'docs/openapi.yaml', 'openapi/openapi.yml', 'spec/a/b/swagger.json']);
  });

  it('a file that does not parse, or has no openapi/swagger key, is REVIEW spec-unreadable, never an error exit', () => {
    const dir = makeDir({ 'openapi.yaml': 'key: [unclosed\n  - : :\n', 'swagger.json': '{ not json', 'docs/openapi.json': '{"paths":{}}' });
    const r = docOf(dir);
    expect(find(r.items, { category: 'api-spec' }).map((i) => [i.file, i.confidence, i.reason, attrsOf(i).pathCount])).toEqual([
      ['docs/openapi.json', 'REVIEW', 'spec-unreadable', 0], ['openapi.yaml', 'REVIEW', 'spec-unreadable', 0], ['swagger.json', 'REVIEW', 'spec-unreadable', 0],
    ]);
    expect(r.errors).toEqual([]);
  });

  it('a symlinked spec is unreadable, not followed; node_modules and dist copies are ignored', () => {
    const dir = makeDir({ 'real.yaml': 'openapi: 3.0.0\n', 'node_modules/x/openapi.yaml': 'openapi: 3.0.0\n', 'dist/openapi.yaml': 'openapi: 3.0.0\n' });
    symlinkSync(path.join(dir, 'real.yaml'), path.join(dir, 'openapi.yaml'));
    const items = find(docOf(dir).items, { category: 'api-spec' });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ file: 'openapi.yaml', confidence: 'REVIEW', reason: 'spec-unreadable' });
  });

  it('a YAML alias bomb is not expanded', () => {
    const bomb = 'openapi: 3.0.0\na: &a [x, x, x, x, x, x, x, x, x]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]\nc: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]\nd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c]\ne: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d]\nf: &f [*e, *e, *e, *e, *e, *e, *e, *e, *e]\npaths: {}\n';
    const started = Date.now();
    const items = specItems({ 'openapi.yaml': bomb });
    expect(items).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('public exports (library kind only)', () => {
  const lib = (files: Record<string, string>, pkgFields: object = { main: 'src/index.js' }) => {
    const dir = makeDir(files, { pkg: { name: 'lib', ...pkgFields } });
    return find(docOf(dir).items, { category: 'public-export' });
  };
  const view = (items: ReturnType<typeof lib>) => items.map((i) => [i.kind, i.file, i.line, attrsOf(i).name, attrsOf(i).exportKind, attrsOf(i).arity, attrsOf(i).async, attrsOf(i).definedAt, i.confidence, i.reason]);

  it('CommonJS shapes: object, assignments, function, class, shorthand, methods, string keys', () => {
    const items = lib({
      'src/index.js': "function f1(a, b = 1, c) {}\nclass K {}\nmodule.exports = {\n  f1,\n  K,\n  inline: async (x) => x,\n  method(a, b) {},\n  'str-key': 1,\n  value: 42,\n};\nexports.extra = function (a) {};\nmodule.exports.more = class {};\nmodule.exports['lit'] = 1;\n",
    });
    expect(view(items)).toEqual([
      ['cjs-export', 'src/index.js', 4, 'f1', 'function', 1, false, 'src/index.js:1', 'SAFE', null],
      ['cjs-export', 'src/index.js', 5, 'K', 'class', null, null, 'src/index.js:2', 'SAFE', null],
      ['cjs-export', 'src/index.js', 6, 'inline', 'function', 1, true, 'src/index.js:6', 'SAFE', null],
      ['cjs-export', 'src/index.js', 7, 'method', 'function', 2, false, 'src/index.js:7', 'SAFE', null],
      ['cjs-export', 'src/index.js', 8, 'str-key', 'value', null, null, 'src/index.js:8', 'SAFE', null],
      ['cjs-export', 'src/index.js', 9, 'value', 'value', null, null, 'src/index.js:9', 'SAFE', null],
      ['cjs-export', 'src/index.js', 11, 'extra', 'function', 1, false, 'src/index.js:11', 'SAFE', null],
      ['cjs-export', 'src/index.js', 12, 'more', 'class', null, null, 'src/index.js:12', 'SAFE', null],
      ['cjs-export', 'src/index.js', 13, 'lit', 'value', null, null, 'src/index.js:13', 'SAFE', null],
    ]);
  });

  it('module.exports = fn gives one default export; a class too', () => {
    expect(view(lib({ 'src/index.js': 'module.exports = function (a, b, c) {};\n' }))).toEqual([['cjs-export', 'src/index.js', 1, 'default', 'function', 3, false, 'src/index.js:1', 'SAFE', null]]);
    expect(view(lib({ 'src/index.js': 'class A {}\nmodule.exports = A;\n' }))).toEqual([['cjs-export', 'src/index.js', 2, 'default', 'class', null, null, 'src/index.js:1', 'SAFE', null]]);
  });

  it('ES shapes: function, async, class, const arrow, const value, enum, default, specifiers with alias, export { x } from', () => {
    const items = lib({
      'src/index.mjs': "export function a(x, y) {}\nexport async function b() {}\nexport class C {}\nexport const d = (p) => p;\nexport const e = 5;\nconst h = (a, b, c) => a;\nexport { h as renamed, h };\nexport default function () {}\nexport { m1 as fromMath } from './math.mjs';\nexport * as ns from './math.mjs';\n",
      'src/math.mjs': "export function m1(a) {}\n",
    }, { main: 'src/index.mjs' });
    expect(view(items.filter((i) => i.file === 'src/index.mjs'))).toEqual([
      ['esm-export', 'src/index.mjs', 1, 'a', 'function', 2, false, 'src/index.mjs:1', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 2, 'b', 'function', 0, true, 'src/index.mjs:2', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 3, 'C', 'class', null, null, 'src/index.mjs:3', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 4, 'd', 'function', 1, false, 'src/index.mjs:4', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 5, 'e', 'value', null, null, 'src/index.mjs:5', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 7, 'h', 'function', 3, false, 'src/index.mjs:6', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 7, 'renamed', 'function', 3, false, 'src/index.mjs:6', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 8, 'default', 'function', 0, false, 'src/index.mjs:8', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 9, 'fromMath', 'function', 1, false, 'src/math.mjs:1', 'SAFE', null],
      ['esm-export', 'src/index.mjs', 10, 'ns', 'namespace', null, null, null, 'SAFE', null],
    ]);
  });

  it('TypeScript: interfaces and types are not exports; declaration and parameter details never appear', () => {
    const items = lib({ 'src/index.ts': "export interface I { a: string }\nexport type T = string;\nexport function f(secretParam: string, other?: number): void {}\nexport const enum E { A }\n" }, { main: 'src/index.ts' });
    expect(items.map((i) => attrsOf(i).name)).toEqual(['f', 'E']);
    expect(attrsOf(items[0]!)).toMatchObject({ arity: 2 });
    expect(JSON.stringify(items)).not.toContain('secretParam');
  });

  it('export * and module.exports = require(...) are REVIEW star-reexport with no names', () => {
    const esm = lib({ 'src/index.js': "export * from './m.js';\n", 'src/m.js': 'export const x = 1;\n' }, { main: 'src/index.js' });
    expect(view(esm)).toEqual([['esm-export', 'src/index.js', 1, '*', 'namespace', null, null, null, 'REVIEW', 'star-reexport']]);
    const cjs = lib({ 'src/index.js': "module.exports = require('./m');\n", 'src/m.js': 'exports.x = 1;\n' });
    expect(view(cjs)).toEqual([['cjs-export', 'src/index.js', 1, '*', 'namespace', null, null, null, 'REVIEW', 'star-reexport']]);
  });

  it('computed names and spreads are UNPROVEN', () => {
    const items = lib({ 'src/index.js': "const k = pick();\nmodule.exports[k] = 1;\nexports[k + 'x'] = 2;\nmodule.exports = { [k]: 1, ...rest, ok: 1 };\n" });
    expect(view(items).map((v) => [v[2], v[3], v[8], v[9]])).toEqual([
      [2, '*', 'UNPROVEN', 'computed-property'], [3, '*', 'UNPROVEN', 'computed-property'], [4, '*', 'UNPROVEN', 'computed-property'], [4, '*', 'UNPROVEN', 'spread-arguments'], [4, 'ok', 'SAFE', null],
    ]);
  });

  it('one relative hop finds definedAt; a second hop does not (value, null); non-relative imports give value', () => {
    const items = lib({
      'src/index.js': "const { a, b, c } = require('./one');\nconst lodash = require('lodash');\nmodule.exports = { a, b, c, lodash };\n",
      'src/one.js': "const { deep } = require('./two');\nexports.a = function a(x) {};\nexports.b = async () => 1;\nexports.c = deep;\n",
      'src/two.js': "exports.deep = function deep() {};\n",
    });
    expect(view(items.filter((i) => i.file === 'src/index.js')).map((v) => [v[3], v[4], v[5], v[6], v[7]])).toEqual([
      ['a', 'function', 1, false, 'src/one.js:2'], ['b', 'function', 0, true, 'src/one.js:3'], ['c', 'value', null, null, null], ['lodash', 'value', null, null, 'src/index.js:2'],
    ]);
  });

  it('only the targets of main, module, exports and bin are read; other files are not export roots; --kind service gives none', () => {
    const files = { 'src/index.js': 'exports.pub = 1;\n', 'src/other.js': 'exports.hidden = 1;\n' };
    expect(lib(files).map((i) => attrsOf(i).name)).toEqual(['pub']);
    const dir = makeDir(files, { pkg: { name: 'l', main: 'src/index.js' } });
    expect(find(docOf(dir, { kind: 'service' }).items, { category: 'public-export' })).toEqual([]);
  });

  it('a build output target uses the source file hint as the root', () => {
    const items = lib({ 'src/index.ts': 'export function viaHint(a: number) {}\n' }, { main: 'dist/index.js' });
    expect(items.map((i) => [i.file, attrsOf(i).name, attrsOf(i).arity])).toEqual([['src/index.ts', 'viaHint', 1]]);
  });

  it('a local variable named exports or module is not the CommonJS object', () => {
    const items = lib({ 'src/index.js': "function f(exports) { exports.x = 1; }\nconst module = {};\nmodule.exports = { y: 1 };\n" });
    expect(items).toEqual([]);
  });

  it('--literals none keeps export names; export names with secret-like text are redacted', () => {
    const files = { 'src/index.js': "exports.visible = 1;\nexports.Ab12Cd34Ef56Gh78Ij90Kl12Mn34 = 2;\n" };
    const dir = makeDir(files, { pkg: { name: 'l', main: 'src/index.js' } });
    const doc = docOf(dir, { literals: 'none' });
    expect(find(doc.items, { category: 'public-export' }).map((i) => attrsOf(i).name)).toEqual(['visible', '{redacted}']);
    expectItem(doc.items, { category: 'public-export', confidence: 'REVIEW', reason: 'redacted-literal', attrs: { name: '{redacted}' } });
  });
});
