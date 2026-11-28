import { describe, it, expect } from 'vitest';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { detectInDir } from '../src/detect/index.js';
import { makeDir } from './helpers.js';

describe('detectInDir reads configuration files with the text rules (T27)', () => {
  it('reports package.json, Dockerfile, workflow and script findings with file and line, and counts the files', async () => {
    const d = makeDir({
      'package.json': '{\n  "name": "svc",\n  "scripts": { "start": "node --trace-atomics-wait src/a.js" }\n}\n',
      'Dockerfile': 'FROM centos:7\nCMD ["node", "src/a.js"]\n',
      '.github/workflows/ci.yml': 'jobs:\n  t:\n    runs-on: macos-12\n',
      'scripts/run.sh': '#!/bin/sh\nnode --openssl-legacy-provider a.js\n',
      'src/a.js': 'console.log(1);\n',
    });
    const r = await detectInDir(d);
    expect(r.filesScanned).toBe(1);
    expect(r.configFilesScanned).toBe(4);
    expect(r.findings.map((f) => `${f.file}:${f.line}:${f.ruleId}:${f.severity}`)).toEqual([
      '.github/workflows/ci.yml:3:NX-R047:requires-testing',
      'Dockerfile:1:NX-R047:must-fix',
      'package.json:3:NX-R044:requires-testing',
      'scripts/run.sh:2:NX-R045:requires-testing',
    ]);
    expect(r.countsBySeverity['must-fix']).toBe(1);
    expect(r.verdict).toBe('FINDINGS');
  });
  it('never reads .env files and ignores node_modules, dist and build', async () => {
    const d = makeDir({
      '.env': 'NODE_OPTIONS=--trace-atomics-wait\nTOKEN=SECRET-VALUE\n',
      'node_modules/x/package.json': '{ "scripts": { "a": "node --trace-atomics-wait b.js" } }\n',
      'dist/Dockerfile': 'FROM centos:7\n',
      'build/run.sh': 'node --trace-atomics-wait\n',
      'package.json': '{}\n',
      'src/a.js': 'console.log(1);\n',
    });
    const r = await detectInDir(d);
    expect(r.findings).toEqual([]);
    expect(r.configFilesScanned).toBe(1);
    expect(JSON.stringify(r)).not.toContain('SECRET-VALUE');
  });
  it('a clean project stays CLEAN with config files present', async () => {
    const d = makeDir({ 'package.json': '{ "name": "x", "main": "src/a.js" }\n', 'Dockerfile': 'FROM node:24.1.0-slim\nCMD ["node", "src/a.js"]\n', 'src/a.js': 'console.log(1);\n' });
    const r = await detectInDir(d);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('CLEAN');
  });
  it('a main that resolves is not reported; a main that does not resolve beside an index.js is', async () => {
    const ok = await detectInDir(makeDir({ 'package.json': '{ "main": "lib/start.js" }\n', 'lib/start.js': 'console.log(1);\n' }));
    expect(ok.findings).toEqual([]);
    const bad = await detectInDir(makeDir({ 'package.json': '{\n  "main": "lib/start.js"\n}\n', 'index.js': 'console.log(1);\n' }));
    expect(bad.findings.map((f) => `${f.file}:${f.line}:${f.ruleId}`)).toEqual(['package.json:2:NX-R046']);
  });
  it('a symbolic link to a config file is not followed (the same rule as for source files)', async () => {
    const d = makeDir({ 'real/Dockerfile': 'FROM node:24.1.0-slim\n', 'other/Dockerfile': 'FROM centos:7\n', 'src/a.js': 'console.log(1);\n' });
    symlinkSync(path.join(d, 'other', 'Dockerfile'), path.join(d, 'Dockerfile'));
    const r = await detectInDir(d);
    expect(r.configFilesScanned).toBe(2); // real/Dockerfile and other/Dockerfile; the link at the root is not listed
    expect(r.findings.map((f) => f.file)).toEqual(['other/Dockerfile']);
  });
  it('a workspace package.json in a subdirectory is read with its own directory for the main check', async () => {
    const r = await detectInDir(makeDir({ 'packages/a/package.json': '{ "main": "x.js" }\n', 'packages/a/index.js': 'module.exports = 1;\n' }));
    expect(r.findings.map((f) => `${f.file}:${f.ruleId}`)).toEqual(['packages/a/package.json:NX-R046']);
  });
});
