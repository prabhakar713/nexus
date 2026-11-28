import { describe, it, expect } from 'vitest';
import { analyseRuntimeText, runtimeFileKind, type RuntimeFileKind } from '../src/core/runtime-bump.js';
import { applyEdits } from '../src/core/edit.js';
import { runConfigRecipe } from './config-recipe-harness.js';

/**
 * T36: where `nexus bump-runtime` already does a thing, the new nexus.cfg.* recipes must produce IDENTICAL output for the same input.
 * The inputs are the ones of test/bump-runtime.test.ts. Differences are listed, each with the reason, in DELTAS: they are the catalogue's EXTEND items.
 */
const RECIPE_FOR: Record<RuntimeFileKind, string> = {
  'dockerfile': 'nexus.cfg.container-node-tag',
  'node-version-file': 'nexus.cfg.node-version-file',
  'tool-versions': 'nexus.cfg.exact-pin-files',
  'package-json': 'nexus.cfg.engines-node',
  'workflow': 'nexus.cfg.github-setup-node',
};

function bumpText(file: string, text: string, pin?: string): string {
  const edits = analyseRuntimeText(file, text, { pin }).sites.flatMap((s) => s.edits);
  return edits.length ? applyEdits(text, edits) : text;
}
function cfgText(file: string, text: string, pin?: string): string {
  const kind = runtimeFileKind(file) ?? 'dockerfile'; // compose, GitLab CI and Bitbucket files are not known to bump-runtime; the container recipe reads them
  return runConfigRecipe(RECIPE_FOR[kind], file, text, { ctx: pin ? { pin } : undefined }).text;
}

const wf = (v: string, extra = '') => `name: ci\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${v}\n${extra}      - run: npm ci\n`;
const pj = (engines: string) => `{\n  "name": "svc",\n  "engines": {\n    "node": "${engines}"\n  },\n  "scripts": { "node": "18" }\n}\n`;
const WF = '.github/workflows/ci.yml';
const sha = (c: string) => c.repeat(64);

interface In { name: string; file: string; text: string; pin?: string }
const SAME: In[] = [
  { name: 'multi-stage with platform, alpine, docker.io/library, bookworm-slim', file: 'Dockerfile', text: 'FROM node:18 AS build\nRUN npm ci\nFROM --platform=linux/amd64 node:20-alpine\nFROM docker.io/library/node:16-slim\nFROM node:22-bookworm-slim AS x\n' },
  { name: 'digests, exact, buster, a variable without a default', file: 'Dockerfile', text: ['FROM node:18@sha256:' + sha('a'), 'FROM node:18.19.0-alpine@sha256:' + sha('b'), 'FROM node:${V}', 'FROM node:18-buster', 'FROM node:18.19.0', ''].join('\n') },
  { name: 'exact version with the pin', file: 'Dockerfile', text: 'FROM node:18.19.0-slim\n', pin: '24.22.3' },
  { name: 'lookalikes', file: 'Dockerfile', text: 'FROM centos:7\nFROM nodejs:18\nFROM myorg/node:18\nFROM registry.local:5000/node:18\nFROM node\nFROM node:lts\nFROM node:24\nFROM node:25-alpine\n# FROM node:18\nRUN echo FROM node:18\n' },
  { name: 'CRLF', file: 'Dockerfile', text: 'FROM node:18\r\nRUN a\r\n' },
  { name: 'api/Dockerfile.prod', file: 'api/Dockerfile.prod', text: 'FROM node:14\nCOPY . .\n' },
  { name: 'nvmrc major', file: '.nvmrc', text: '18\n' },
  { name: 'nvmrc v and CRLF', file: '.nvmrc', text: 'v20\r\n' },
  { name: 'node-version with spaces', file: 'sub/.node-version', text: '  22  \n' },
  { name: 'nvmrc exact without the pin', file: '.nvmrc', text: 'v18.19.0\n' },
  { name: 'nvmrc exact with the pin', file: '.nvmrc', text: 'v18.19.0\n', pin: '24.22.3' },
  { name: 'nvmrc already 24, newer, aliases', file: '.nvmrc', text: '24\n' },
  { name: 'nvmrc v24.1.0', file: '.nvmrc', text: 'v24.1.0\n' },
  { name: 'nvmrc lts/*', file: '.nvmrc', text: 'lts/*\n' },
  { name: 'nvmrc node', file: '.nvmrc', text: 'node\n' },
  { name: 'nvmrc 25', file: '.nvmrc', text: '25\n' },
  { name: '.tool-versions', file: '.tool-versions', text: 'python 3.11.4\nnodejs 18\nnode 20 # comment\nnodejs 18.19.0 system\ngolang 1.20\n' },
  ...(['>=18', '>=18.12.0', '18', '18.x', '^18', '^18.2.0', 'v20'] as const).map((v): In => ({ name: `engines ${v}`, file: 'package.json', text: pj(v) })),
  ...(['18.19.0', '>=24', '>=24.1.0', '^24', '24'] as const).map((v): In => ({ name: `engines ${v} (no pin)`, file: 'package.json', text: pj(v) })),
  { name: 'engines exact with the pin', file: 'package.json', text: pj('18.19.0'), pin: '24.22.3' },
  { name: 'no engines', file: 'package.json', text: '{ "name": "x", "scripts": { "start": "node 18" } }\n' },
  { name: 'invalid JSON', file: 'package.json', text: '{ not json' },
  ...(['18', "'18'", '"20.x"', '${{ matrix.node }}', '18.19.0'] as const).map((v): In => ({ name: `setup-node ${v}`, file: WF, text: wf(v) })),
  { name: 'setup-node exact with the pin', file: WF, text: wf('18.19.0'), pin: '24.22.3' },
  { name: 'node-version-file input', file: WF, text: 'name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version-file: .nvmrc\n' },
  { name: 'matrix list', file: WF, text: 'name: ci\non: push\njobs:\n  t:\n    runs-on: x\n    strategy:\n      matrix:\n        node: [16, 18, 20]\n    steps:\n      - run: echo hi\n' },
  { name: 'another action', file: WF, text: 'name: ci\non: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: acme/not-setup-node@v1\n        with:\n          node-version: 18\n' },
  { name: 'invalid YAML', file: WF, text: 'jobs: [unclosed\n' },
];

describe('T36: the config recipes match nexus bump-runtime on the bump-runtime inputs', () => {
  for (const i of SAME) {
    it(`${i.file}: ${i.name}`, () => {
      expect(cfgText(i.file, i.text, i.pin)).toBe(bumpText(i.file, i.text, i.pin));
    });
  }
});

/** Each EXTEND delta: bump-runtime leaves the text alone (or differs), the config recipe does more, on purpose (catalogue.md EXTEND notes). */
describe('T36: the deliberate differences from nexus bump-runtime', () => {
  const deltas: Array<{ what: string; file: string; text: string; bump: string; cfg: string }> = [
    { what: 'ARG default behind FROM node:${ARG}', file: 'Dockerfile', text: 'ARG V=18\nFROM node:${V}\n', bump: 'ARG V=18\nFROM node:${V}\n', cfg: 'ARG V=24\nFROM node:${V}\n' },
    { what: 'COPY --from=node:<tag>', file: 'Dockerfile', text: 'FROM scratch\nCOPY --from=node:18 /a /b\n', bump: 'FROM scratch\nCOPY --from=node:18 /a /b\n', cfg: 'FROM scratch\nCOPY --from=node:24 /a /b\n' },
    { what: 'a FROM-looking word on a continuation line is not an instruction (bump-runtime would rewrite it)', file: 'Dockerfile', text: 'FROM alpine\nRUN echo \\\n  FROM node:18\n', bump: 'FROM alpine\nRUN echo \\\n  FROM node:24\n', cfg: 'FROM alpine\nRUN echo \\\n  FROM node:18\n' },
    { what: 'docker-compose image', file: 'docker-compose.yml', text: 'services:\n  a:\n    image: node:18\n', bump: 'services:\n  a:\n    image: node:18\n', cfg: 'services:\n  a:\n    image: node:24\n' },
    { what: '.gitlab-ci.yml image', file: '.gitlab-ci.yml', text: 'image: node:18\n', bump: 'image: node:18\n', cfg: 'image: node:24\n' },
    { what: 'bitbucket-pipelines image', file: 'bitbucket-pipelines.yml', text: 'image: node:18\n', bump: 'image: node:18\n', cfg: 'image: node:24\n' },
    { what: 'engines: || alternation', file: 'package.json', text: pj('^18 || ^20'), bump: pj('^18 || ^20'), cfg: pj('>=24') },
    { what: 'engines: upper-bounded range wholly below 24', file: 'package.json', text: pj('>=16 <21'), bump: pj('>=16 <21'), cfg: pj('>=24') },
    { what: 'engines: tilde range', file: 'package.json', text: pj('~18.19.0'), bump: pj('~18.19.0'), cfg: pj('>=24') },
    { what: 'engines: upper bound that reaches 24 stays REVIEW in both', file: 'package.json', text: pj('>=18 <26'), bump: pj('>=18 <26'), cfg: pj('>=18 <26') },
    { what: 'lts/<codename> alias', file: '.nvmrc', text: 'lts/hydrogen\n', bump: 'lts/hydrogen\n', cfg: 'lts/krypton\n' },
    // bump-runtime skips a comment line only by accident ('# ci' has a space, so it is not one token); a comment written without a space is taken for the version and stops the scan
    { what: 'a comment line with no space before the version (bump-runtime stops at it)', file: '.nvmrc', text: '#ci\n16\n', bump: '#ci\n16\n', cfg: '#ci\n24\n' },
    { what: 'a comment line with a space before the version (both rewrite the version)', file: '.nvmrc', text: '# ci\n16\n', bump: '# ci\n24\n', cfg: '# ci\n24\n' },
  ];
  for (const d of deltas) {
    it(d.what, () => {
      expect(bumpText(d.file, d.text)).toBe(d.bump);
      expect(cfgText(d.file, d.text)).toBe(d.cfg);
    });
  }
});
