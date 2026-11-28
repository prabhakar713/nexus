import { describe, it, expect } from 'vitest';
import { scanProject } from '../src/scanner/index.js';
import { bumpRuntime } from '../src/commands/bump-runtime.js';
import { detectInConfigText } from '../src/detect/index.js';
import { makeDir } from './helpers.js';

describe('M029: scan and bump-runtime parity + skipped selector reporting', () => {
  it('HC-08: scan reads nested .nvmrc, .node-version, .tool-versions and package.json like bump-runtime (excluding dist/node_modules)', async () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'root', private: true }),
      'svc/.nvmrc': '18.19.0\n',
      'svc/.node-version': '16\n',
      'svc/.tool-versions': 'nodejs 20\n',
      'svc/package.json': JSON.stringify({ name: 'svc', engines: { node: '>=16' } }),
      'dist/.nvmrc': '14\n',
      'dist/package.json': JSON.stringify({ name: 'dist', engines: { node: '14' } }),
    });
    const scan = await scanProject(dir);
    const files = scan.nodeVersions.map((v) => v.file).sort();
    expect(files).toEqual(['svc/.node-version', 'svc/.nvmrc', 'svc/.tool-versions', 'svc/package.json (engines.node)']);
    expect(scan.upgrade.declaredMajors).toEqual([16, 18, 20]);
    expect(scan.upgrade.canUpgradeTo24).toBe(true);

    const bump = await bumpRuntime(dir, { write: false });
    expect(bump.sites.filter((s) => s.confidence === 'SAFE').length).toBe(3); // svc/.node-version, svc/.tool-versions, svc/package.json
    expect(bump.sites.some((s) => s.reason === 'exact-version-pin')).toBe(true); // svc/.nvmrc
  });

  it('HC-05: private-registry node image is reported as REVIEW in bump-runtime, never silently skipped', async () => {
    const dir = makeDir({
      'package.json': '{}',
      Dockerfile: 'FROM registry.bank.example/mirror/node:16\n',
    });
    const bump = await bumpRuntime(dir, { write: false });
    expect(bump.totalEdits).toBe(0);
    expect(bump.sites).toMatchObject([{ file: 'Dockerfile', confidence: 'REVIEW', reason: 'private-registry-image', action: 'left-unchanged' }]);
  });

  it('HC-16: variable Dockerfile image tag is flagged as REVIEW by detect instead of silent skip', () => {
    const findings = detectInConfigText('Dockerfile', 'ARG NODE_VERSION=18\nFROM node:${NODE_VERSION}-alpine\n');
    expect(findings.some((f) => f.ruleId === 'NX-R047' && f.confidence === 'REVIEW')).toBe(true);
  });

  it('HC-17 / M029: bump-runtime lists out-of-scope selectors (Jenkins, GitLab CI, Helm, compose, pnpm/yarn pin, shell nvm) in notHandled + notes', async () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'svc', packageManager: 'pnpm@9.1.0' }),
      Jenkinsfile: "pipeline { tools { nodejs 'NodeJS18' } }\n",
      '.gitlab-ci.yml': 'image: node:18-alpine\n',
      'deploy/helm/values.yaml': 'runtime:\n  nodeVersion: "18"\n',
      'docker-compose.yml': 'services:\n  api:\n    image: node:18\n',
      'scripts/run.sh': '#!/bin/sh\nnvm use 18\n',
    });
    const bump = await bumpRuntime(dir, { write: false });
    expect(bump.notHandled.map((x) => `${x.kind}:${x.file}`).sort()).toEqual([
      'compose:docker-compose.yml',
      'gitlab-ci:.gitlab-ci.yml',
      'jenkins:Jenkinsfile',
      'k8s-helm:deploy/helm/values.yaml',
      'package-manager:package.json',
      'shell-script:scripts/run.sh',
    ]);
    expect(bump.notes.some((n) => /not edited by bump-runtime/i.test(n))).toBe(true);
  });
});
