import { readFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { readLockfile } from '../core/lockfile.js';

export interface UpdatePlanGroup {
  package: string;
  installed: string;
  latestInLeap: string;
  bumpType: 'major' | 'minor' | 'patch' | 'up-to-date';
  group: string;
}

export interface UpdatePlanReport {
  schema: 1;
  kind: 'nexus-update-plan/1';
  dir: string;
  generatedAt: string;
  catalogExportedAt: string | null;
  groups: UpdatePlanGroup[];
}

function extractVersions(rawEntry: unknown): string[] {
  if (!Array.isArray(rawEntry)) return [];
  const vers: string[] = [];
  for (const item of rawEntry) {
    if (typeof item === 'string' && semver.valid(item)) vers.push(item);
    else if (item && typeof item === 'object' && typeof (item as { version?: unknown }).version === 'string' && semver.valid((item as { version: string }).version)) {
      vers.push((item as { version: string }).version);
    }
  }
  return vers.sort(semver.rcompare);
}

/** Renovate-style offline LEAP update planner (`T175`): groups certified minor/patch vs major bumps cleanly. */
export function buildUpdatePlan(projectDir: string, catalogFile: string, now?: string): UpdatePlanReport {
  const root = path.resolve(projectDir);
  const lock = readLockfile(root);
  const catalogRaw = JSON.parse(readFileSync(path.resolve(catalogFile), 'utf8')) as {
    exportedAt?: string;
    packages?: Record<string, unknown>;
  };

  const packagesMap = catalogRaw.packages ?? {};
  const groups: UpdatePlanGroup[] = [];
  const seen = new Set<string>();

  for (const pkg of lock.packages) {
    if (!pkg.version || !semver.valid(pkg.version)) continue;
    if (seen.has(pkg.name)) continue;
    seen.add(pkg.name);

    const available = extractVersions(packagesMap[pkg.realName] ?? packagesMap[pkg.name]);
    if (available.length === 0) continue;
    const latest = available[0]!;
    if (semver.lte(latest, pkg.version)) {
      groups.push({ package: pkg.name, installed: pkg.version, latestInLeap: latest, bumpType: 'up-to-date', group: 'up-to-date' });
      continue;
    }

    const diff = semver.diff(pkg.version, latest);
    const bumpType: UpdatePlanGroup['bumpType'] =
      diff === 'major' || diff === 'premajor' ? 'major'
      : diff === 'minor' || diff === 'preminor' ? 'minor'
      : 'patch';
    groups.push({
      package: pkg.name,
      installed: pkg.version,
      latestInLeap: latest,
      bumpType,
      group: bumpType === 'major' ? `major:${pkg.name}` : 'minor-and-patch-batch',
    });
  }

  groups.sort((a, b) => a.package.localeCompare(b.package));
  return {
    schema: 1,
    kind: 'nexus-update-plan/1',
    dir: root,
    generatedAt: now ?? new Date().toISOString(),
    catalogExportedAt: catalogRaw.exportedAt ?? null,
    groups,
  };
}
