import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { analyseRuntimeText, runtimeFileKind } from '../src/core/runtime-bump.js';
import { applyEdits } from '../src/core/edit.js';
import { bumpRuntime } from '../src/commands/bump-runtime.js';
import { main } from '../src/cli/index.js';
import { capture, git, makeDir, makeRepo } from './helpers.js';

function bump(rel: string, text: string, pin?: string): { text: string; sites: ReturnType<typeof analyseRuntimeText>['sites']; notes: string[] } {
  const a = analyseRuntimeText(rel, text, { pin });
  const edits = a.sites.flatMap((s) => s.edits);
  const out = edits.length ? applyEdits(text, edits) : text;
  // idempotent: a second pass finds nothing to change
  const again = analyseRuntimeText(rel, out, { pin });
  expect(again.sites.flatMap((s) => s.edits), `${rel}: not idempotent`).toEqual([]);
  return { text: out, sites: a.sites, notes: a.notes };
}

describe('runtime config recipe (T29): Dockerfile', () => {
  it('moves plain official node tags and keeps everything else', () => {
    const src = 'FROM node:18 AS build\nRUN npm ci\nFROM --platform=linux/amd64 node:20-alpine\nFROM docker.io/library/node:16-slim\nFROM node:22-bookworm-slim AS x\n';
    const r = bump('Dockerfile', src);
    expect(r.text).toBe('FROM node:24 AS build\nRUN npm ci\nFROM --platform=linux/amd64 node:24-alpine\nFROM docker.io/library/node:24-slim\nFROM node:24-bookworm-slim AS x\n');
    expect(r.notes.length).toBe(1);
    expect(r.notes[0]).toMatch(/musl/);
  });
  it('never touches a digest, a variable tag, an OS-specific tag or an exact version (without --pin)', () => {
    const src = [
      'FROM node:18@sha256:' + 'a'.repeat(64),
      'FROM node:18.19.0-alpine@sha256:' + 'b'.repeat(64),
      'ARG V=18',
      'FROM node:${V}',
      'FROM node:18-buster',
      'FROM node:18.19.0',
      '',
    ].join('\n');
    const r = bump('Dockerfile', src);
    expect(r.text).toBe(src);
    expect(r.sites.map((s) => s.reason).sort()).toEqual(['digest-pinned', 'digest-pinned', 'exact-version-pin', 'os-specific-tag', 'variable-tag']);
    expect(r.sites.every((s) => s.confidence === 'REVIEW')).toBe(true);
  });
  it('an exact version is moved only to the operator-supplied pin', () => {
    expect(bump('Dockerfile', 'FROM node:18.19.0-slim\n', '24.22.3').text).toBe('FROM node:24.22.3-slim\n');
  });
  it('lookalikes: other images, names that contain node, untagged, lts, already 24 or newer', () => {
    const src = 'FROM centos:7\nFROM nodejs:18\nFROM node\nFROM node:lts\nFROM node:24\nFROM node:25-alpine\n# FROM node:18\nRUN echo FROM node:18\n';
    const r = bump('Dockerfile', src);
    expect(r.text).toBe(src);
    expect(r.sites).toEqual([]);
  });
  it('HC-05: private-registry node images are reported as REVIEW private-registry-image and never edited', () => {
    const src = 'FROM myorg/node:18\nFROM registry.local:5000/node:18\nFROM registry.bank.example/mirror/node:16\n';
    const r = bump('Dockerfile', src);
    expect(r.text).toBe(src);
    expect(r.sites.map((s) => `${s.confidence}:${s.reason}`)).toEqual([
      'REVIEW:private-registry-image',
      'REVIEW:private-registry-image',
      'REVIEW:private-registry-image',
    ]);
  });
  it('keeps CRLF line endings', () => {
    expect(bump('Dockerfile', 'FROM node:18\r\nRUN a\r\n').text).toBe('FROM node:24\r\nRUN a\r\n');
  });
  it('recognises file names', () => {
    expect(['Dockerfile', 'api/Dockerfile.prod', 'x.Dockerfile', '.nvmrc', 'a/.node-version', '.tool-versions', 'package.json', '.github/workflows/ci.yml'].map(runtimeFileKind))
      .toEqual(['dockerfile', 'dockerfile', 'dockerfile', 'node-version-file', 'node-version-file', 'tool-versions', 'package-json', 'workflow']);
    expect(runtimeFileKind('docs/readme.md')).toBeNull();
    expect(runtimeFileKind('Dockerfile.md.txt')).toBe('dockerfile'); // matches the Dockerfile.* convention, same as the detect rules
  });
});

describe('runtime config recipe (T29): version files', () => {
  it('.nvmrc and .node-version: major only, keeping the v prefix and the line ending', () => {
    expect(bump('.nvmrc', '18\n').text).toBe('24\n');
    expect(bump('.nvmrc', 'v20\r\n').text).toBe('v24\r\n');
    expect(bump('sub/.node-version', '  22  \n').text).toBe('  24  \n');
  });
  it('an exact version is REVIEW without --pin, and keeps the v with --pin', () => {
    const r = bump('.nvmrc', 'v18.19.0\n');
    expect(r.text).toBe('v18.19.0\n');
    expect(r.sites[0]!.reason).toBe('exact-version-pin');
    expect(r.notes[0]).toMatch(/--pin/);
    expect(bump('.nvmrc', 'v18.19.0\n', '24.22.3').text).toBe('v24.22.3\n');
  });
  it('already 24 or an alias is untouched; an LTS alias for an old line is reported as REVIEW only when it names a version', () => {
    for (const s of ['24\n', 'v24.1.0\n', 'lts/*\n', 'node\n', '25\n']) expect(bump('.nvmrc', s).sites).toEqual([]);
  });
  it('.tool-versions rewrites only the nodejs and node lines', () => {
    const src = 'python 3.11.4\nnodejs 18\nnode 20 # comment\nnodejs 18.19.0 system\ngolang 1.20\n';
    const r = bump('.tool-versions', src);
    expect(r.text).toBe('python 3.11.4\nnodejs 24\nnode 24 # comment\nnodejs 18.19.0 system\ngolang 1.20\n');
  });
});

describe('runtime config recipe (T29): package.json engines.node', () => {
  const pj = (engines: string) => `{\n  "name": "svc",\n  "engines": {\n    "node": "${engines}"\n  },\n  "scripts": { "node": "18" }\n}\n`;
  const cases: Array<[string, string]> = [['>=18', '>=24'], ['>=18.12.0', '>=24'], ['18', '24'], ['18.x', '24.x'], ['^18', '^24'], ['^18.2.0', '^24.0.0'], ['v20', '24']];
  for (const [from, to] of cases) {
    it(`${from} -> ${to}`, () => expect(bump('package.json', pj(from)).text).toBe(pj(to)));
  }
  it('complex ranges, ~ ranges and exact versions are REVIEW and unchanged', () => {
    for (const v of ['>=16 <21', '^18 || ^20', '~18.19.0', '18.19.0']) {
      const r = bump('package.json', pj(v));
      expect(r.text).toBe(pj(v));
      expect(r.sites.map((s) => s.confidence)).toEqual(['REVIEW']);
    }
  });
  it('already >=24, a missing engines block and invalid JSON are untouched', () => {
    expect(bump('package.json', pj('>=24')).sites).toEqual([]);
    expect(bump('package.json', '{ "name": "x", "scripts": { "start": "node 18" } }\n').sites).toEqual([]);
    expect(bump('package.json', '{ not json').sites).toEqual([]);
  });
  it('edits only the engines value, not other keys named node', () => {
    const r = bump('package.json', pj('>=18'));
    expect(r.text).toContain('"scripts": { "node": "18" }');
  });
});

describe('runtime config recipe (T29): GitHub Actions setup-node', () => {
  const wf = (v: string, extra = '') => `name: ci\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${v}\n${extra}      - run: npm ci\n`;
  it('plain, single-quoted and double-quoted literals', () => {
    expect(bump('.github/workflows/ci.yml', wf('18')).text).toBe(wf('24'));
    expect(bump('.github/workflows/ci.yml', wf("'18'")).text).toBe(wf("'24'"));
    expect(bump('.github/workflows/ci.yaml', wf('"20.x"')).text).toBe(wf('"24.x"'));
  });
  it('an expression, an exact version and node-version-file are not rewritten', () => {
    const e = bump('.github/workflows/ci.yml', wf('${{ matrix.node }}'));
    expect(e.text).toBe(wf('${{ matrix.node }}'));
    expect(e.sites[0]!.reason).toBe('expression');
    expect(bump('.github/workflows/ci.yml', wf('18.19.0')).sites[0]!.reason).toBe('exact-version-pin');
    const nv = "name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version-file: .nvmrc\n";
    expect(bump('.github/workflows/ci.yml', nv).sites).toEqual([]);
  });
  it('a matrix list of old versions is reported, not rewritten', () => {
    const src = 'name: ci\non: push\njobs:\n  t:\n    runs-on: x\n    strategy:\n      matrix:\n        node: [16, 18, 20]\n    steps:\n      - run: echo hi\n';
    const r = bump('.github/workflows/ci.yml', src);
    expect(r.text).toBe(src);
    expect(r.sites.map((s) => s.reason)).toEqual(['matrix-list']);
  });
  it('another action with a node-version input is a lookalike and is untouched', () => {
    const src = 'name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: acme/not-setup-node@v1\n        with:\n          node-version: 18\n';
    expect(bump('.github/workflows/ci.yml', src).sites).toEqual([]);
  });
  it('invalid YAML is left alone', () => {
    expect(bump('.github/workflows/ci.yml', 'jobs: [unclosed\n').sites).toEqual([]);
  });
});

const SERVICE = {
  'Dockerfile': 'FROM node:18-alpine\nCOPY . .\n',
  '.nvmrc': '18\n',
  'package.json': '{\n  "name": "svc",\n  "engines": { "node": ">=18" }\n}\n',
  '.github/workflows/ci.yml': 'name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 18\n',
  'node_modules/dep/Dockerfile': 'FROM node:10\n',
  'src/index.js': 'console.log(1);\n',
};

describe('runtime config recipe (T29): the command', () => {
  it('dry run by default: reports, writes nothing, names no source text', async () => {
    const dir = makeRepo(SERVICE);
    const before = readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
    const r = await bumpRuntime(dir, { write: false });
    expect(r.mode).toBe('dry-run');
    expect(r.filesScanned).toBe(4); // node_modules is ignored
    expect(r.totalEdits).toBe(4);
    expect(r.changed.map((c) => c.file).sort()).toEqual(['.github/workflows/ci.yml', '.nvmrc', 'Dockerfile', 'package.json']);
    expect(readFileSync(path.join(dir, 'Dockerfile'), 'utf8')).toBe(before);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(JSON.stringify(r)).not.toContain('alpine\\n');
    expect(r.notes.join(' ')).toMatch(/musl/);
  });
  it('--write changes the four files and leaves the rest; a second run changes nothing', async () => {
    const dir = makeRepo(SERVICE);
    const r = await bumpRuntime(dir, { write: true });
    expect(r.errors).toEqual([]);
    expect(r.totalEdits).toBe(4);
    expect(readFileSync(path.join(dir, 'Dockerfile'), 'utf8')).toBe('FROM node:24-alpine\nCOPY . .\n');
    expect(readFileSync(path.join(dir, '.nvmrc'), 'utf8')).toBe('24\n');
    expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).engines.node).toBe('>=24');
    expect(readFileSync(path.join(dir, 'node_modules/dep/Dockerfile'), 'utf8')).toBe('FROM node:10\n');
    expect(readFileSync(path.join(dir, 'src/index.js'), 'utf8')).toBe('console.log(1);\n');
    const again = await bumpRuntime(dir, { write: false });
    expect(again.totalEdits).toBe(0);
    expect(git(dir, 'status', '--porcelain').split('\n').filter(Boolean).length).toBe(4);
  });
  it('--write refuses a dirty git tree and a non-git folder; --force overrides', async () => {
    const dirty = makeRepo(SERVICE);
    writeFileSync(path.join(dirty, 'src/index.js'), 'console.log(2);\n');
    await expect(bumpRuntime(dirty, { write: true })).rejects.toThrow(/uncommitted/);
    const plain = makeDir(SERVICE);
    await expect(bumpRuntime(plain, { write: true })).rejects.toThrow(/not a git repository/);
    expect((await bumpRuntime(plain, { write: true, force: true })).totalEdits).toBe(4);
  });
  it('--check and --write cannot be combined; --pin must be 24.x.y', async () => {
    const dir = makeDir(SERVICE);
    await expect(bumpRuntime(dir, { write: true, check: true })).rejects.toThrow(/--check/);
    await expect(bumpRuntime(dir, { write: false, pin: '22.1.0' })).rejects.toThrow(/--pin/);
    await expect(bumpRuntime(dir, { write: false, pin: '24' })).rejects.toThrow(/--pin/);
  });
  it('a symbolic link is skipped, not followed', async () => {
    const dir = makeDir({ 'real/Dockerfile': 'FROM node:18\n' });
    symlinkSync(path.join(dir, 'real/Dockerfile'), path.join(dir, 'Dockerfile.link'));
    const r = await bumpRuntime(dir, { write: false });
    expect(r.changed.map((c) => c.file)).toEqual(['real/Dockerfile']);
  });
  it('a BOM and CRLF in package.json survive', async () => {
    const dir = makeDir({ 'package.json': '\uFEFF{\r\n  "engines": { "node": ">=18" }\r\n}\r\n' });
    await bumpRuntime(dir, { write: true, force: true });
    expect(readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe('\uFEFF{\r\n  "engines": { "node": ">=24" }\r\n}\r\n');
  });
  it('CLI exit codes: dry run 0, --check with edits 1, clean 0, bad option 2', async () => {
    const dir = makeRepo(SERVICE);
    expect((await capture(() => main(['node', 'nexus', 'bump-runtime', dir]))).code).toBe(0);
    expect((await capture(() => main(['node', 'nexus', 'bump-runtime', dir, '--check']))).code).toBe(1);
    expect((await capture(() => main(['node', 'nexus', 'bump-runtime', dir, '--write', '--check']))).code).toBe(2);
    expect((await capture(() => main(['node', 'nexus', 'bump-runtime', dir, '--write', '-q']))).code).toBe(0);
    expect((await capture(() => main(['node', 'nexus', 'bump-runtime', dir, '--check']))).code).toBe(0);
  });
});
