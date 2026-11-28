import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NOT_SCANNED, scanProject } from '../src/scanner/index.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const pkg = (o: object) => JSON.stringify(o);

describe('non-code surfaces (T22)', () => {
  it('lists .tool-versions (nodejs or node, first version only, comments ignored)', async () => {
    const r = await scanProject(makeDir({ 'package.json': '{}', '.tool-versions': '# tools\npython 3.12.1\nnodejs 18.19.0 system # fallback\n' }));
    expect(r.nodeVersions).toEqual([{ file: '.tool-versions', declared: '18.19.0', kind: 'tool-versions' }]);
    const r2 = await scanProject(makeDir({ 'package.json': '{}', '.tool-versions': 'node lts\n' }));
    expect(r2.nodeVersions.map((v) => v.declared)).toEqual(['lts']);
  });
  it('lists docker-compose node images, including a registry prefix, and ignores other images and comments', async () => {
    const r = await scanProject(makeDir({
      'package.json': '{}',
      'docker-compose.yml': 'services:\n  web:\n    image: node:20-alpine\n  db:\n    image: postgres:16\n  cache:\n    image: myregistry.local/mirror/node:18\n# image: node:14\n',
      'compose.override.yaml': 'services:\n  w2:\n    image: node:22\n',
    }));
    expect(r.nodeVersions.filter((v) => v.kind === 'compose').map((v) => [v.file, v.declared])).toEqual([
      ['compose.override.yaml', '22'], ['docker-compose.yml', '20-alpine'], ['docker-compose.yml', '18'],
    ]);
  });
  it('an unparseable compose file is a per-file error, not silence', async () => {
    const r = await scanProject(makeDir({ 'package.json': '{}', 'docker-compose.yml': 'services: [unclosed\n' }));
    expect(r.fileStatus).toContainEqual({ file: 'docker-compose.yml', status: 'error', reason: 'not valid YAML' });
    expect(r.warnings).toContain('could not parse YAML: docker-compose.yml');
  });
  it('classifies engines.node as plain major, range or unusual', async () => {
    const cls = async (node: string) => (await scanProject(makeDir({ 'package.json': pkg({ engines: { node } }) }))).enginesClass;
    expect(await cls('18')).toEqual({ declared: '18', class: 'plain-major', major: 18 });
    expect(await cls('>=18 <23')).toEqual({ declared: '>=18 <23', class: 'range', major: 18 });
    expect(await cls('^18 || ^20')).toMatchObject({ class: 'range', major: 18 });
    expect(await cls('lts/*')).toEqual({ declared: 'lts/*', class: 'unusual', major: null });
    expect((await scanProject(makeDir({ 'package.json': '{}' }))).enginesClass).toBeNull();
  });
  it('compares @types/node with the target', async () => {
    const t = async (deps: object) => (await scanProject(makeDir({ 'package.json': pkg(deps) }))).typesNode;
    expect(await t({ devDependencies: { '@types/node': '^18.19.0' } })).toEqual({ declared: '^18.19.0', major: 18, matchesTarget: false });
    expect(await t({ dependencies: { '@types/node': '^24.0.0' } })).toEqual({ declared: '^24.0.0', major: 24, matchesTarget: true });
    expect(await t({})).toBeNull();
  });
  it('proposes changes as text only and never edits a file', async () => {
    const files = { 'package.json': pkg({ engines: { node: '18' }, devDependencies: { '@types/node': '^18.0.0' } }), '.nvmrc': '18\n', Dockerfile: 'FROM node:18-alpine\n', '.tool-versions': 'nodejs 18.0.0\n' };
    const d = makeDir(files);
    const r = await scanProject(d);
    expect(r.suggestions.map((s) => s.kind).sort()).toEqual(['dockerfile', 'engines', 'nvmrc', 'tool-versions', 'types-node']);
    for (const s of r.suggestions) expect(s.text).toMatch(/NEXUS does not edit/);
    for (const [f, text] of Object.entries(files)) expect(readFileSync(path.join(d, f), 'utf8')).toBe(text);
  });
  it('proposes nothing for a project already on 24', async () => {
    const r = await scanProject(makeDir({ 'package.json': pkg({ engines: { node: '24' }, devDependencies: { '@types/node': '^24' } }), '.nvmrc': '24\n' }));
    expect(r.suggestions).toEqual([]);
  });
  it('says out loud which platforms are NOT scanned', async () => {
    const r = await scanProject(makeDir({ 'package.json': '{}' }));
    expect(r.notScanned).toEqual(NOT_SCANNED);
    for (const name of ['Terraform', 'CloudFormation', 'Azure DevOps', 'Bamboo', 'TeamCity']) {
      expect(r.notScanned.join(' ')).toContain(name);
    }
    expect(r.notScanned.join(' ')).not.toContain('Kubernetes');
    expect(r.notScanned.join(' ')).not.toContain('Helm');
  });
  it('appears in the scan command output', async () => {
    const r = await capture(() => main(['node', 'nexus', 'scan', makeDir({ 'package.json': '{}' })]));
    expect(JSON.parse(r.out).notScanned.length).toBe(NOT_SCANNED.length);
  });
});
