import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanProject } from '../src/scanner/index.js';
import { readLockfile } from '../src/core/lockfile.js';
import { parseYamlBounded, YAML_MAX_CHARS } from '../src/core/yaml-parse.js';
import { MAX_FILE_BYTES } from '../src/core/files.js';

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'nx-bound-'));
}

describe('parser bounds (SEC-011)', () => {
  it('a 64 KiB Jenkins line of nodejs and spaces finishes quickly and finds no version', async () => {
    const root = scratch();
    writeFileSync(path.join(root, 'package.json'), '{}');
    writeFileSync(path.join(root, 'Jenkinsfile'), 'nodejs' + ' '.repeat(64 * 1024));
    const started = Date.now();
    const report = await scanProject(root);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(report.ci.find((c) => c.kind === 'jenkins')?.versions ?? []).toEqual([]);
  });

  it('a Jenkinsfile over 2 MiB is not read', async () => {
    const root = scratch();
    writeFileSync(path.join(root, 'package.json'), '{}');
    writeFileSync(path.join(root, 'Jenkinsfile'), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    const report = await scanProject(root);
    expect(report.fileStatus).toContainEqual({ file: 'Jenkinsfile', status: 'skipped', reason: 'larger than 2 MiB' });
    expect(report.ci.filter((c) => c.kind === 'jenkins')).toEqual([]);
  });

  it('a lockfile nested 30000 deep is a typed error, not a stack overflow', () => {
    const root = scratch();
    let inner = '{"version":"1.0.0"}';
    for (let i = 0; i < 30000; i++) inner = `{"version":"1.0.0","dependencies":{"n":${inner}}}`;
    writeFileSync(path.join(root, 'package-lock.json'), `{"name":"x","lockfileVersion":1,"dependencies":{"root":${inner}}}`);
    expect(() => readLockfile(root)).toThrow(/package-lock\.json is nested too deeply/);
    try { readLockfile(root); } catch (e) { expect((e as Error).message).not.toMatch(/call stack/i); }
  });

  it('an alias bomb is refused quickly and does not change Object.prototype', () => {
    const proto = Object.prototype as { polluted?: unknown };
    delete proto.polluted;
    const bomb = `a: &a ["lol","lol","lol","lol","lol","lol","lol","lol","lol"]\nb: [${Array.from({ length: 101 }, () => '*a').join(',')}]\n`;
    const started = Date.now();
    expect(() => parseYamlBounded(bomb)).toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(proto.polluted).toBeUndefined();
  });

  it('a __proto__ key does not pollute Object.prototype', () => {
    const proto = Object.prototype as { polluted?: unknown };
    delete proto.polluted;
    parseYamlBounded('"__proto__":\n  polluted: true\n');
    expect(proto.polluted).toBeUndefined();
  });

  it('a document over 1 MiB is refused before parsing', () => {
    expect(() => parseYamlBounded('note: ' + 'a'.repeat(YAML_MAX_CHARS))).toThrow(/larger than 1 MiB/);
  });

  it('a small document still parses', () => {
    expect(parseYamlBounded('image: node:18-alpine\n')).toEqual({ image: 'node:18-alpine' });
  });
});
