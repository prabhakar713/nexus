import { describe, it, expect } from 'vitest';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanProject } from '../src/scanner/index.js';
import { makeDir } from './helpers.js';

describe('scanProject (extended)', () => {
  it('reads GitHub Actions node-version and matrix versions', async () => {
    const d = makeDir({
      'package.json': '{}',
      '.github/workflows/ci.yml': 'jobs:\n  t:\n    strategy:\n      matrix:\n        node: [18, 20]\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 18.19.0\n',
    });
    const r = await scanProject(d);
    expect(r.ci).toEqual([{ file: '.github/workflows/ci.yml', kind: 'github-actions', versions: ['18', '20', '18.19.0'] }]);
  });
  it('reads Jenkinsfile versions', async () => {
    const d = makeDir({ 'package.json': '{}', Jenkinsfile: "pipeline { agent any\n tools { nodejs 'NodeJS18' }\n environment { NODE_VERSION = '18.19.1' }\n stages { stage('x') { steps { sh 'nvm use 18' } } } }\n" });
    const v = (await scanProject(d)).ci[0].versions;
    expect(v).toEqual(expect.arrayContaining(['NodeJS18', '18.19.1', '18']));
  });
  it('reads a Node image pin in a Kubernetes manifest, a CronJob and a Helm values file', async () => {
    const d = makeDir({
      'package.json': '{}',
      'deploy/k8s/deployment.yaml': 'spec:\n  containers:\n    - name: api\n      image: node:14.21.3-alpine\n',
      'deploy/cronjob.yaml': 'spec:\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          containers:\n            - image: node:16.20.2-alpine\n',
      'deploy/helm/payments/values.yaml': 'image:\n  repository: registry.example.test/payments\nruntime:\n  nodeVersion: "14.21.3"\n  baseImage: "node:14-alpine"\n',
      'deploy/helm/payments/templates/deployment.yaml': 'image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"\n',
      'notes/random.yaml': 'image: node:12-alpine\n',
    });
    const pins = (await scanProject(d)).nodeVersions.filter((v) => v.kind === 'k8s');
    expect(pins.map((v) => `${v.file} ${v.declared}`).sort()).toEqual([
      'deploy/cronjob.yaml 16.20.2-alpine',
      'deploy/helm/payments/values.yaml 14-alpine',
      'deploy/helm/payments/values.yaml 14.21.3',
      'deploy/k8s/deployment.yaml 14.21.3-alpine',
    ]);
  });
  it('detects PM2 interpreter and systemd without reading environment values', async () => {
    const d = makeDir({
      'package.json': '{}',
      'ecosystem.config.js': "module.exports = { apps: [{ name: 'a', script: 'x.js', interpreter: '/home/app/.nvm/versions/node/v18.19.0/bin/node', env: { DB_PASSWORD: 'SECRET' } }] };\n",
      'deploy/app.service': '[Service]\nEnvironment=TOKEN=SECRET\nExecStart=/home/app/.nvm/versions/node/v18/bin/node /srv/app/server.js\n',
    });
    const r = await scanProject(d);
    expect(r.processManagers).toEqual([
      { file: 'ecosystem.config.js', kind: 'pm2', interpreter: '/home/app/.nvm/versions/node/v18.19.0/bin/node' },
      { file: 'deploy/app.service', kind: 'systemd', referencesNode: true, usesNvm: true },
    ]);
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });
  it('lists native-module hints and module type', async () => {
    const d = makeDir({ 'package.json': JSON.stringify({ type: 'module', dependencies: { bcrypt: '5', oracledb: '6', express: '4' }, devDependencies: { esbuild: '0' } }) });
    const r = await scanProject(d);
    expect(r.nativeHints).toEqual(['bcrypt', 'esbuild', 'oracledb']);
    expect(r.moduleType).toBe('module');
  });
  it('warns on missing versions, mismatched versions and missing lockfile', async () => {
    expect((await scanProject(makeDir({ 'package.json': '{}' }))).warnings).toEqual([
      'no Node.js version declared in package.json, .nvmrc, .node-version or a Dockerfile', 'no lockfile found']);
    const w = (await scanProject(makeDir({ 'package.json': '{"engines":{"node":">=18"}}', '.nvmrc': '20\n', 'package-lock.json': '{}' }))).warnings;
    expect(w).toEqual(['Node.js versions declared in different places name different major versions; confirm which one production uses']);
  });
  it('does not warn when declarations agree on the major version', async () => {
    const d = makeDir({ 'package.json': '{"engines":{"node":">=18"}}', '.nvmrc': 'v18.19.0\n', Dockerfile: 'FROM node:18-alpine\n', 'package-lock.json': '{}' });
    expect((await scanProject(d)).warnings).toEqual([]);
  });
  it('reports generated directories and does not follow symlinks out of the project', async () => {
    const outside = makeDir({ 'Dockerfile': 'FROM node:12\n' });
    const d = makeDir({ 'package.json': '{}', 'dist/x.js': '' });
    symlinkSync(outside, path.join(d, 'linked'));
    const r = await scanProject(d);
    expect(r.generatedDirs).toEqual(['dist']);
    expect(r.nodeVersions).toEqual([]);
  });
  it('does not fail on a missing package.json', async () => {
    const d = mkdtempSync(path.join(tmpdir(), 'nx-')); writeFileSync(path.join(d, 'x.txt'), '');
    expect((await scanProject(d)).warnings[0]).toMatch(/package.json not found/);
  });
});
