import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanProject } from '../src/scanner/index.js';

const make = (files: Record<string, string>) => {
  const d = mkdtempSync(path.join(tmpdir(), 'nx-'));
  for (const [k, v] of Object.entries(files)) writeFileSync(path.join(d, k), v);
  return d;
};

describe('scanProject', () => {
  it('reads engines.node and ignores engines.npm', async () => {
    const d = make({ 'package.json': JSON.stringify({ engines: { npm: '>=9' } }) });
    expect((await scanProject(d)).nodeVersions).toEqual([]);
  });
  it('collects versions from package.json, .nvmrc and Dockerfile', async () => {
    const d = make({ 'package.json': JSON.stringify({ engines: { node: '>=18' }, dependencies: { express: '4' } }), '.nvmrc': 'v18.19.0\n', Dockerfile: 'FROM node:18-alpine\n' });
    const r = await scanProject(d);
    expect(r.nodeVersions.map((v) => v.declared)).toEqual(['>=18', 'v18.19.0', '18-alpine']);
    expect(r.frameworks).toEqual(['Express']);
  });
  it('hasTypescript only when tsconfig.json exists', async () => {
    expect((await scanProject(make({ 'package.json': '{}' }))).hasTypescript).toBe(false);
    expect((await scanProject(make({ 'package.json': '{}', 'tsconfig.json': '{}' }))).hasTypescript).toBe(true);
  });
});
