import { writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { readLockfile } from '../core/lockfile.js';

export interface SbomDocument {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  metadata: { properties: Array<{ name: string; value: string }> };
  components: Array<{
    type: 'library';
    name: string;
    version: string;
    purl: string;
    hashes?: Array<{ alg: string; content: string }>;
  }>;
}

const DISCLAIMER = 'This is a minimal inventory and not a replacement for the bank\'s approved SCA tooling.';

function purlFor(name: string, version: string): string {
  const encoded = name.startsWith('@') ? `%40${name.slice(1)}` : name;
  return `pkg:npm/${encoded}@${version}`;
}

function hashFromIntegrity(integrity: string | null): Array<{ alg: string; content: string }> | undefined {
  if (!integrity) return undefined;
  const m = integrity.match(/^sha512-(.+)$/);
  if (!m) return undefined;
  return [{ alg: 'SHA-512', content: Buffer.from(m[1], 'base64').toString('hex') }];
}

export interface SbomResult { doc: SbomDocument; lockfileVersion: number; partial: boolean; missing: string[] }

/**
 * A CycloneDX inventory from package-lock.json. lockfileVersion 1 is read-only and partial (T23): a version 1 lockfile has
 * no engines, install-script or peer data, so the document says so in metadata.properties and lists only what the lockfile holds.
 * A version 1 entry whose version is not a plain semver (a git or file reference) is left out and counted in a property.
 */
export function buildSbomResult(dir: string): SbomResult {
  const lock = readLockfile(dir);
  const components: SbomDocument['components'] = [];
  let skipped = 0;
  for (const pkg of lock.packages) {
    if (!pkg.version) continue;
    if (lock.partial && !semver.valid(pkg.version)) { skipped++; continue; }
    const hashes = hashFromIntegrity(pkg.integrity);
    components.push({ type: 'library', name: pkg.name, version: pkg.version, purl: purlFor(pkg.name, pkg.version), ...(hashes ? { hashes } : {}) });
  }
  components.sort((a, b) => a.purl.localeCompare(b.purl));
  const properties = [{ name: 'nexus:disclaimer', value: DISCLAIMER }];
  if (lock.lockfileName && lock.lockfileName !== 'package-lock.json') {
    properties.push({ name: 'nexus:lockfile', value: lock.lockfileName });
  }
  if (lock.partial) {
    properties.push({ name: 'nexus:lockfileVersion', value: String(lock.lockfileVersion) });
    properties.push({ name: 'nexus:partial', value: 'true' });
    properties.push({ name: 'nexus:missing', value: lock.missing.join(',') });
    if (skipped > 0) properties.push({ name: 'nexus:skipped-non-registry-versions', value: String(skipped) });
  }
  return { doc: { bomFormat: 'CycloneDX', specVersion: '1.5', metadata: { properties }, components }, lockfileVersion: lock.lockfileVersion, partial: lock.partial, missing: lock.missing };
}

export function buildSbom(dir: string): SbomDocument {
  return buildSbomResult(dir).doc;
}

export function writeSbom(dir: string, outFile: string): SbomDocument {
  const doc = buildSbom(dir);
  writeFileSync(path.resolve(outFile), JSON.stringify(doc, null, 2) + '\n', 'utf8');
  return doc;
}
