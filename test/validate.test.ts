import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validateProject } from '../src/commands/validate.js';
import { isInside } from '../src/core/inside.js';
import { makeDir } from './helpers.js';

function hasDocker(): boolean {
  return spawnSync('docker', ['version'], { encoding: 'utf8' }).status === 0;
}

const pkg = JSON.stringify({
  name: 'tiny',
  scripts: { test: 'node -e "process.exit(0)"' },
});

describe('validate', () => {
  it('without --execute plans every stage as not run', () => {
    const dir = makeDir({ 'package.json': pkg });
    let called = false;
    const r = validateProject(dir, {
      node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: false,
      exec: () => { called = true; return { status: 0, stdout: '', stderr: '' }; },
    });
    expect(called).toBe(false);
    expect(r.stages.every((s) => s.status === 'not-run' && s.reason === 'execute not requested')).toBe(true);
    expect(r.warning).toMatch(/sandbox/);
  });

  it('provider none never passes', () => {
    const dir = makeDir({ 'package.json': pkg });
    const r = validateProject(dir, { node: 24, provider: 'none', execute: true });
    expect(r.stages.every((s) => s.status === 'not-run' && s.reason === 'no runtime provider available')).toBe(true);
  });

  it('uses npm ci --ignore-scripts, the node binary, and script not defined', () => {
    const dir = makeDir({ 'package.json': pkg });
    const evidence = makeDir({});
    const calls: string[][] = [];
    const r = validateProject(dir, {
      node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, out: evidence,
      exec: (bin, args) => { calls.push([bin, ...args]); return { status: 0, stdout: 'ok', stderr: '' }; },
    });
    expect(calls[0][0]).toBe(path.join('/opt/node24/bin', process.platform === 'win32' ? 'npm.cmd' : 'npm'));
    expect(calls[0].slice(1)).toEqual(['ci', '--ignore-scripts']);
    expect(r.stages.find((s) => s.stage === 'lint')).toMatchObject({ status: 'not-run', reason: 'script not defined' });
    expect(r.stages.find((s) => s.stage === 'build')).toMatchObject({ status: 'not-run', reason: 'script not defined' });
    expect(r.stages.find((s) => s.stage === 'test')?.status).toBe('passed');
    const log = readFileSync(r.stages.find((s) => s.stage === 'install')?.logFile ?? '', 'utf8');
    expect(log).toContain('ok');
    expect(isInside(dir, evidence)).toBe(false);
  });

  it('omits --ignore-scripts when allowScripts is set', () => {
    const dir = makeDir({ 'package.json': pkg });
    const calls: string[][] = [];
    validateProject(dir, {
      node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, allowScripts: true, out: makeDir({}),
      exec: (bin, args) => { calls.push([bin, ...args]); return { status: 0, stdout: '', stderr: '' }; },
    });
    expect(calls[0].slice(1)).toEqual(['ci']);
  });

  it('redacts env values whose names match token, password, secret, key or proxy', () => {
    const dir = makeDir({ 'package.json': pkg });
    const evidence = makeDir({});
    const leak = 'synthetic-token-value-991';
    process.env.NEXUS_TEST_TOKEN = leak;
    process.env.NEXUS_COLOR = 'visible-color-value';
    try {
      const r = validateProject(dir, {
        node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, out: evidence,
        exec: () => ({ status: 0, stdout: `${leak} ${process.env.NEXUS_COLOR}`, stderr: '' }),
      });
      const log = readFileSync(r.stages[0].logFile ?? '', 'utf8');
      expect(log).not.toContain(leak);
      expect(log).toContain('[redacted]');
      expect(log).toContain('visible-color-value');
    } finally {
      delete process.env.NEXUS_TEST_TOKEN;
      delete process.env.NEXUS_COLOR;
    }
  });

  it('NEGATIVE: refuses an evidence directory inside the project', () => {
    const dir = makeDir({ 'package.json': pkg });
    expect(() => validateProject(dir, {
      node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, out: dir,
    })).toThrow(/inside the project/);
  });

  it('docker arguments mount a copy, not the real directory', () => {
    const dir = makeDir({ 'package.json': pkg, 'src/a.js': 'const n = 1;\n' });
    let cwd = '';
    const calls: string[] = [];
    validateProject(dir, {
      node: 24, provider: 'docker', execute: true, out: makeDir({}),
      exec: (bin, args, work) => {
        cwd = work;
        calls.push([bin, ...args].join(' '));
        expect(existsSync(path.join(work, 'package.json'))).toBe(true);
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    expect(cwd).not.toBe(path.resolve(dir));
    expect(calls[0]).toContain('node:24');
    expect(calls[0]).toContain('npm');
    expect(calls[0]).toContain('ci');
    expect(calls[0]).toContain('--ignore-scripts');
    expect(calls.join('\n')).not.toContain(path.resolve(dir));
  });

  it.skipIf(!hasDocker())('docker integration leaves the real project unchanged', () => {
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'tiny', version: '1.0.0', scripts: { lint: 'node -e "process.exit(0)"', test: 'node -e "process.exit(0)"', build: 'node -e "process.exit(0)"' } }),
      'package-lock.json': JSON.stringify({ name: 'tiny', lockfileVersion: 3, requires: true, packages: { '': { name: 'tiny', version: '1.0.0' } } }),
      'src/a.js': 'const n = 1;\n',
    });
    const before = readFileSync(path.join(dir, 'src/a.js'), 'utf8');
    const image = spawnSync('docker', ['image', 'inspect', 'node:24'], { encoding: 'utf8' }).status === 0;
    if (!image) return;
    const r = validateProject(dir, { node: 24, provider: 'docker', execute: true, out: makeDir({}) });
    expect(readFileSync(path.join(dir, 'src/a.js'), 'utf8')).toBe(before);
    for (const stage of r.stages) {
      if (stage.status === 'passed') expect(stage.exitCode).toBe(0);
      else expect(['failed', 'not-run']).toContain(stage.status);
    }
  });
});
