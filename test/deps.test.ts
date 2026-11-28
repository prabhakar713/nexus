import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { analyseLockfile } from '../src/commands/deps.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

function lock(version: number, packages: Record<string, unknown>): string {
  return JSON.stringify({ lockfileVersion: version, packages });
}

describe('deps', () => {
  it('counts direct and transitive packages and classifies engines, scripts and hints', () => {
    const dir = makeDir({
      'package-lock.json': lock(3, {
        '': { dependencies: { 'left-pad': '1.0.0' }, devDependencies: { bcrypt: '5.0.0' } },
        'node_modules/left-pad': { version: '1.0.0', engines: { node: '>=12 <20' } },
        'node_modules/ok': { version: '2.0.0', engines: { node: '^18 || ^20 || >=22' } },
        'node_modules/bcrypt': { version: '5.0.0', hasInstallScript: true },
        'node_modules/opt': { version: '1.0.0', optional: true },
        'node_modules/peerpkg': { version: '1.0.0', peer: true },
      }),
    });
    const r = analyseLockfile(dir, 24);
    expect(r.lockfileVersion).toBe(3);
    expect(r.directCount).toBe(2);
    expect(r.transitiveCount).toBe(3);
    expect(r.incompatibleEngines.map((p) => p.name)).toEqual(['left-pad']);
    expect(r.incompatibleEngines[0].enginesNode).toBe('>=12 <20');
    expect(r.installScripts).toEqual(['bcrypt']);
    expect(r.nativeHints).toEqual(['bcrypt']);
    expect(r.optional).toEqual(['opt']);
    expect(r.peer).toEqual(['peerpkg']);
    expect(r.enginesNote).toMatch(/declared, not proven/);
  });

  it('reads lockfileVersion 2', () => {
    const dir = makeDir({ 'package-lock.json': lock(2, { '': {}, 'node_modules/a': { version: '1.0.0' } }) });
    expect(analyseLockfile(dir, 24).lockfileVersion).toBe(2);
  });

  // T23 (2026-11-28): this test used to expect lockfileVersion 1 to be REFUSED. The decision changed (DECISIONS.md D18):
  // v1 is now read read-only and reported as partial. The "never regenerate a lockfile" assertion is kept; the refusal moved to unknown versions below.
  it('lockfileVersion 1 is read read-only, marked partial with a missing list, and the lockfile is not regenerated', () => {
    const text = JSON.stringify({
      lockfileVersion: 1, requires: true,
      dependencies: {
        a: { version: '1.0.0', integrity: 'sha512-AAAA', dependencies: { nested: { version: '2.0.0' } } },
        bcrypt: { version: '5.0.0', optional: true },
        'git-dep': { version: 'github:org/repo#abc' },
      },
    });
    const dir = makeDir({ 'package-lock.json': text });
    const file = path.join(dir, 'package-lock.json');
    const r = analyseLockfile(dir, 24);
    expect(r.lockfileVersion).toBe(1);
    expect(r.partial).toBe(true);
    expect(r.missing).toEqual(['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive']);
    expect(r.packageCount).toBe(4);
    expect(r.directCount).toBeNull();
    expect(r.transitiveCount).toBeNull();
    expect(r.nativeHints).toEqual(['bcrypt']);
    expect(r.optional).toEqual(['bcrypt']);
    expect(r.incompatibleEngines).toEqual([]); // not known, which is what `missing` says
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(readdirSync(dir)).toEqual(['package-lock.json']);
  });

  it('versions 2 and 3 are not partial', () => {
    const dir = makeDir({ 'package-lock.json': lock(3, { '': {}, 'node_modules/a': { version: '1.0.0' } }) });
    const r = analyseLockfile(dir, 24);
    expect(r.partial).toBe(false);
    expect(r.missing).toEqual([]);
    expect(r.packageCount).toBe(1);
  });

  it('NEGATIVE: an unknown or missing lockfileVersion is still refused', () => {
    for (const v of [0, 4, undefined, '2']) {
      const dir = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: v, packages: {} }) });
      expect(() => analyseLockfile(dir, 24)).toThrow(/lockfileVersion .* is not supported/);
    }
  });

  it('NEGATIVE: a lockfile that is not JSON is refused', () => {
    expect(() => analyseLockfile(makeDir({ 'package-lock.json': '{nope' }), 24)).toThrow(/not valid JSON/);
  });

  it('CLI: lockfileVersion 1 exits 0 and prints partial: true', async () => {
    const dir = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0' } } }) });
    const cap = await capture(() => main(['node', 'nexus', 'deps', dir, '--target', '24']));
    expect(cap.code).toBe(0);
    expect(JSON.parse(cap.out)).toMatchObject({ partial: true, lockfileVersion: 1 });
  });

  it('NEGATIVE: a missing lockfile exits 2 and does not create one', async () => {
    const dir = makeDir({ 'package.json': '{}\n' });
    const cap = await capture(() => main(['node', 'nexus', 'deps', dir, '--target', '24']));
    expect(cap.code).toBe(2);
    expect(cap.err).toMatch(/^nexus: /);
    expect(existsSync(path.join(dir, 'package-lock.json'))).toBe(false);
  });
});
