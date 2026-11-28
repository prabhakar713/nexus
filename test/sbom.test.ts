import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildSbom, buildSbomResult, writeSbom } from '../src/commands/sbom.js';
import { makeDir } from './helpers.js';

describe('sbom', () => {
  it('writes CycloneDX 1.5 with a scoped purl, a sha512 hash and a stable order', () => {
    const raw = Buffer.from('abc');
    const integrity = 'sha512-' + raw.toString('base64');
    const packages = {
      'node_modules/@scope/name': { version: '1.2.3', integrity },
      'node_modules/zeta': { version: '1.0.0' },
      '': { version: '0.0.0' },
      'node_modules/alpha': { version: '9.0.0', integrity },
    };
    const dir = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages }) });
    const out = path.join(makeDir({}), 'bom.json');
    const doc = writeSbom(dir, out);
    const again = buildSbom(dir);
    expect(doc.bomFormat).toBe('CycloneDX');
    expect(doc.specVersion).toBe('1.5');
    expect(doc.metadata.properties.some((p) => p.value.includes('not a replacement'))).toBe(true);
    const scoped = doc.components.find((c) => c.name === '@scope/name');
    expect(scoped?.purl).toBe('pkg:npm/%40scope/name@1.2.3');
    expect(scoped?.hashes).toEqual([{ alg: 'SHA-512', content: raw.toString('hex') }]);
    expect(doc.components.map((c) => c.purl)).toEqual([...doc.components.map((c) => c.purl)].sort((a, b) => a.localeCompare(b)));
    expect(JSON.stringify(again)).toBe(JSON.stringify(doc));
    expect(readFileSync(out, 'utf8')).toContain('CycloneDX');
    expect(doc.components.some((c) => c.name === '')).toBe(false);
  });

  // T23 (2026-11-28): used to expect lockfileVersion 1 to be refused. v1 is now read read-only and marked partial (DECISIONS.md D18).
  it('lockfileVersion 1 is read read-only: partial in metadata, only what v1 holds, git refs left out and counted', () => {
    const raw = Buffer.from('v1-hash');
    const text = JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0', integrity: 'sha512-' + raw.toString('base64'), dependencies: { nested: { version: '2.0.0' } } }, 'git-dep': { version: 'github:o/r#abc' } } });
    const dir = makeDir({ 'package-lock.json': text });
    const r = buildSbomResult(dir);
    expect(r.partial).toBe(true);
    expect(r.missing).toEqual(['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive']);
    expect(r.doc.components.map((c) => c.purl)).toEqual(['pkg:npm/a@1.0.0', 'pkg:npm/nested@2.0.0']);
    expect(r.doc.components[0]!.hashes).toEqual([{ alg: 'SHA-512', content: raw.toString('hex') }]);
    const props = Object.fromEntries(r.doc.metadata.properties.map((p) => [p.name, p.value]));
    expect(props['nexus:partial']).toBe('true');
    expect(props['nexus:lockfileVersion']).toBe('1');
    expect(props['nexus:missing']).toBe('engines,hasInstallScript,peer,direct-vs-transitive');
    expect(props['nexus:skipped-non-registry-versions']).toBe('1');
    expect(readFileSync(path.join(dir, 'package-lock.json'), 'utf8')).toBe(text);
  });

  it('versions 2 and 3 carry no partial marker', () => {
    const dir = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/a': { version: '1.0.0' } } }) });
    const r = buildSbomResult(dir);
    expect(r.partial).toBe(false);
    expect(r.doc.metadata.properties.map((p) => p.name)).toEqual(['nexus:disclaimer']);
  });

  it('NEGATIVE: an unknown lockfileVersion and a missing lockfile are refused', () => {
    expect(() => buildSbom(makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 4 }) }))).toThrow(/lockfileVersion 4 is not supported/);
    expect(() => buildSbom(makeDir({ 'package-lock.json': JSON.stringify({}) }))).toThrow(/lockfileVersion missing/);
    expect(() => buildSbom(makeDir({}))).toThrow(/not found/);
  });
});
