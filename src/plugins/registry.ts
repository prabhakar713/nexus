/**
 * Local & Private Enterprise Plugin Registry (Phase 11 Stage E).
 *
 * Works 100% offline / air-gapped using a directory index + SHA-256 checksums,
 * supporting search, install, update, and revocation.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { computePluginSha256 } from './trust.js';
import { SdkPluginMetadataSchema, type SdkPluginMetadata } from './sdk.js';

export interface RegistryPluginEntry {
  meta: SdkPluginMetadata;
  entryFile: string;
  integritySha256: string;
  sourceDir: string;
  revoked: boolean;
  publishedAt: string;
}

export class LocalPluginRegistry {
  private readonly indexPath: string;

  constructor(private readonly registryDir: string) {
    this.indexPath = path.join(path.resolve(registryDir), 'registry-index.json');
  }

  private loadIndex(): RegistryPluginEntry[] {
    if (!existsSync(this.indexPath)) return [];
    return JSON.parse(readFileSync(this.indexPath, 'utf8')) as RegistryPluginEntry[];
  }

  private saveIndex(entries: RegistryPluginEntry[]): void {
    mkdirSync(path.dirname(this.indexPath), { recursive: true });
    writeFileSync(this.indexPath, JSON.stringify(entries, null, 2) + '\n', 'utf8');
  }

  publishLocal(pluginDir: string, entryFile = 'index.js'): RegistryPluginEntry {
    const absDir = path.resolve(pluginDir);
    const manifestPath = path.join(absDir, 'nexus-plugin.json');
    const rawMeta = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
    const meta = SdkPluginMetadataSchema.parse(rawMeta);
    const absEntry = path.join(absDir, entryFile);
    if (!existsSync(absEntry)) {
      throw new Error(`Plugin entry file not found: ${absEntry}`);
    }
    const integritySha256 = computePluginSha256(readFileSync(absEntry));
    const entries = this.loadIndex().filter((e) => !(e.meta.id === meta.id && e.meta.version === meta.version));
    const entry: RegistryPluginEntry = {
      meta,
      entryFile,
      integritySha256,
      sourceDir: absDir,
      revoked: false,
      publishedAt: new Date().toISOString(),
    };
    entries.push(entry);
    this.saveIndex(entries);
    return entry;
  }

  search(query = ''): RegistryPluginEntry[] {
    const q = query.trim().toLowerCase();
    return this.loadIndex().filter(
      (e) =>
        !e.revoked &&
        (q === '' ||
          e.meta.id.toLowerCase().includes(q) ||
          e.meta.name.toLowerCase().includes(q) ||
          e.meta.description.toLowerCase().includes(q) ||
          e.meta.category.toLowerCase().includes(q)),
    );
  }

  install(pluginId: string, targetDir: string, version?: string): RegistryPluginEntry {
    const candidates = this.loadIndex()
      .filter((e) => e.meta.id === pluginId && (!version || e.meta.version === version))
      .sort((a, b) => semver.rcompare(a.meta.version, b.meta.version));

    const picked = candidates[0];
    if (!picked) throw new Error(`Plugin "${pluginId}"${version ? `@${version}` : ''} not found in registry.`);
    if (picked.revoked) throw new Error(`Plugin "${pluginId}@${picked.meta.version}" has been revoked.`);

    const absEntry = path.join(picked.sourceDir, picked.entryFile);
    const actualSha = computePluginSha256(readFileSync(absEntry));
    if (actualSha !== picked.integritySha256) {
      throw new Error(`Integrity mismatch for plugin "${pluginId}@${picked.meta.version}".`);
    }

    const dest = path.join(path.resolve(targetDir), pluginId);
    mkdirSync(dest, { recursive: true });
    cpSync(picked.sourceDir, dest, { recursive: true });
    return picked;
  }

  update(pluginId: string, targetDir: string): RegistryPluginEntry {
    return this.install(pluginId, targetDir);
  }

  revoke(pluginId: string, version?: string): number {
    const entries = this.loadIndex();
    let count = 0;
    for (const e of entries) {
      if (e.meta.id === pluginId && (!version || e.meta.version === version)) {
        e.revoked = true;
        count++;
      }
    }
    this.saveIndex(entries);
    return count;
  }
}
