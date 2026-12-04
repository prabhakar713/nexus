/**
 * WS2.3 Offline Registry Snapshot Importer (Air-Gap Safe).
 *
 * Loads a team-provided JSON or NDJSON registry export containing package
 * metadata (name, versions, engines, deprecated, dist-tags) and exposes a
 * zero-egress `RegistryMetadataProvider` for `analyzeEcosystemDependencies()`.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RegistryMetadataProvider, RegistryPackageMetadata } from './ecosystem-intel.js';

export interface RegistrySnapshotEntry {
  name: string;
  latestVersion?: string | null;
  distTags?: Record<string, string>;
  deprecated?: string | null;
  versions?: Array<{
    version: string;
    enginesNode?: string | null;
    deprecated?: string | null;
  }>;
}

export function parseRegistrySnapshotFile(snapshotPath: string): Map<string, RegistryPackageMetadata> {
  const abs = path.resolve(snapshotPath);
  if (!existsSync(abs)) {
    throw new Error(`Registry snapshot file not found: ${abs}`);
  }
  const raw = readFileSync(abs, 'utf8').trim();
  const map = new Map<string, RegistryPackageMetadata>();
  if (!raw) return map;

  let entries: RegistrySnapshotEntry[] = [];
  if (raw.startsWith('[') || raw.startsWith('{')) {
    const parsed = JSON.parse(raw) as RegistrySnapshotEntry[] | { packages?: RegistrySnapshotEntry[] };
    entries = Array.isArray(parsed) ? parsed : (parsed.packages ?? []);
  } else {
    entries = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as RegistrySnapshotEntry);
  }

  for (const e of entries) {
    if (!e?.name) continue;
    const versions = e.versions ?? [];
    const latestVersion = e.latestVersion ?? e.distTags?.latest ?? versions[versions.length - 1]?.version ?? null;
    const availableVersions = versions.map((v) => v.version);
    const enginesByVersion: Record<string, string | null> = {};
    const deprecatedByVersion: Record<string, string | null> = {};
    const peerDependenciesByVersion: Record<string, Record<string, string>> = {};
    for (const v of versions) {
      enginesByVersion[v.version] = v.enginesNode ?? null;
      deprecatedByVersion[v.version] = v.deprecated ?? e.deprecated ?? null;
      peerDependenciesByVersion[v.version] = {};
    }
    map.set(e.name, {
      name: e.name,
      latestVersion,
      latestStableVersion: latestVersion,
      availableVersions,
      distTags: e.distTags ?? (latestVersion ? { latest: latestVersion } : {}),
      enginesByVersion,
      deprecatedByVersion,
      peerDependenciesByVersion,
      license: null,
      repositoryUrl: null,
    });
  }
  return map;
}

export function createSnapshotRegistryProvider(snapshotPath: string): RegistryMetadataProvider {
  const map = parseRegistrySnapshotFile(snapshotPath);
  return {
    async getPackageMetadata(pkgName: string): Promise<RegistryPackageMetadata | null> {
      return map.get(pkgName) ?? null;
    },
  };
}
