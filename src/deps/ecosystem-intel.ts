/**
 * Advanced Dependency Upgrade & Ecosystem Intelligence Engine (Task 6).
 *
 * Offline-first by default; supports optional HTTPS-validated registry metadata
 * providers with rate-limiting, caching, retries, and secret protection.
 * Evaluates Node.js 14, 16, 18, 20, 22, and 24 compatibility independently
 * (missing engines.node is NEVER treated as proof of compatibility; Node 20
 * support NEVER implies Node 22 or 24 support).
 */

import path from 'node:path';
import semver from 'semver';
import { loadCompat, type CompatRecord } from '../core/dependency-compat.js';
import { findUnusedDirectDeps, findWhyPaths } from '../core/dep-graph.js';
import { buildDependencyGraph, type DependencyGraphReport, type DependencyType } from './graph.js';
import { classifyNativeModules, type NativeModuleEntry } from './native.js';
import { planDependencyUpgrade, type DepsUpgradePlan, type UpgradeStrategy } from './planner.js';
import { TARGET_MAJOR } from '../core/target.js';

export const NODE_MAJORS = [14, 16, 18, 20, 22, 24] as const;
export type NodeCompatibilityStatus = 'verified-compatible' | 'incompatible' | 'unknown';

export type RecommendationCategory =
  | 'safe-patch'
  | 'minor-upgrade'
  | 'major-upgrade'
  | 'runtime-compat-required'
  | 'manual-review-required'
  | 'no-upgrade-required'
  | 'unknown-compatibility';

export interface RegistryPackageMetadata {
  name: string;
  latestVersion: string | null;
  latestStableVersion: string | null;
  availableVersions: string[];
  distTags: Record<string, string>;
  enginesByVersion: Record<string, string | null>;
  deprecatedByVersion: Record<string, string | null>;
  peerDependenciesByVersion: Record<string, Record<string, string>>;
  license: string | null;
  repositoryUrl: string | null;
}

export interface RegistryMetadataProvider {
  getPackageMetadata(pkgName: string, signal?: AbortSignal): Promise<RegistryPackageMetadata | null>;
}

export interface PackageEcosystemAssessment {
  name: string;
  dependencyType: DependencyType;
  installedVersion: string | null;
  declaredRange: string | null;
  latestVersion: string | null;
  recommendedVersion: string | null;
  currentNodeCompat: NodeCompatibilityStatus;
  targetNodeCompat: NodeCompatibilityStatus;
  nodeMatrix: Record<number, NodeCompatibilityStatus>;
  category: RecommendationCategory;
  breakingChangeRisk: 'none' | 'low' | 'medium' | 'high' | 'unknown';
  peerDependencyImpact: string[];
  nativeAddonRisk: NativeModuleEntry | null;
  securityRisk: string | null;
  introducedByPaths: string[][];
  explanation: string;
  evidenceSources: string[];
  offlineSignals?: {
    enginesNode: string | null;
    hasInstallScript: boolean;
    nativeHint: string | null;
    optional: boolean;
    signalClass: 'evaluated' | 'signalled' | 'not-evaluated';
  };
}

export interface LockfileHealthReport {
  packageManager: DependencyGraphReport['packageManager'];
  lockfileVersion: number | null;
  consistent: boolean;
  missingFromLockfile: string[];
  duplicates: DependencyGraphReport['duplicates'];
  peerConflicts: DependencyGraphReport['peerConflicts'];
  cycles: string[][];
  nonRegistrySpecifiers: DependencyGraphReport['nonRegistrySpecifiers'];
  unusedDirectDeps: string[];
  issues: string[];
}

export interface EcosystemDependencyReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  targetMajor: number;
  offlineMode: boolean;
  lockfileHealth: LockfileHealthReport;
  packages: PackageEcosystemAssessment[];
  upgradeOrder: string[];
  manualReviewRequired: string[];
  upgradePlan: DepsUpgradePlan;
  recommendedPmCommand: string | null;
  summary: {
    totalPackages: number;
    verifiedCompatible: number;
    incompatible: number;
    unknownCompatibility: number;
    nativeModules: number;
    safeOrMinorUpgrades: number;
    majorOrManualRequired: number;
  };
  coverage?: {
    totalLocked: number;
    evaluated: number;
    signalled: number;
    notEvaluated: number;
    notEvaluatedDirectDeps: string[];
  };
}

export interface EcosystemAnalysisOptions {
  fromMajor?: number;
  targetMajor?: number;
  strategy?: UpgradeStrategy;
  bankingProfile?: boolean;
  compatFile?: string;
  advisoryDb?: string;
  registryProvider?: RegistryMetadataProvider;
  signal?: AbortSignal;
}

/** Validate registry URLs strictly: HTTPS only, no credentials embedded in URL. */
export function validateRegistryUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refused insecure registry protocol "${parsed.protocol}"; HTTPS is required.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refused registry URL containing embedded credentials.');
  }
  return parsed;
}

/** Rate-limited, cached HTTPS packument client (used only when explicitly enabled). */
export function createHttpsRegistryProvider(opts: {
  registryUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  minIntervalMs?: number;
} = {}): RegistryMetadataProvider {
  const baseUrl = validateRegistryUrl(opts.registryUrl ?? 'https://registry.npmjs.org');
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxRetries = opts.maxRetries ?? 2;
  const minIntervalMs = opts.minIntervalMs ?? 50;
  const cache = new Map<string, RegistryPackageMetadata | null>();
  let lastRequestAt = 0;

  return {
    async getPackageMetadata(pkgName: string, signal?: AbortSignal): Promise<RegistryPackageMetadata | null> {
      if (cache.has(pkgName)) return cache.get(pkgName) ?? null;
      const waitMs = Math.max(0, lastRequestAt + minIntervalMs - Date.now());
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));

      const encoded = pkgName.startsWith('@') ? `@${encodeURIComponent(pkgName.slice(1))}` : encodeURIComponent(pkgName);
      const url = new URL(encoded, baseUrl);
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        lastRequestAt = Date.now();
        const ac = new AbortController();
        const onAbort = () => ac.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => ac.abort(), timeoutMs);
        try {
          const res = await fetch(url.toString(), {
            headers: { Accept: 'application/vnd.npm.install-v1+json, application/json' },
            signal: ac.signal,
          });
          if (res.status === 404) {
            cache.set(pkgName, null);
            return null;
          }
          if (res.status === 429 || res.status >= 500) {
            throw new Error(`Registry HTTP ${res.status}`);
          }
          if (!res.ok) {
            cache.set(pkgName, null);
            return null;
          }
          const json = (await res.json()) as {
            'dist-tags'?: Record<string, string>;
            versions?: Record<string, { engines?: { node?: string }; deprecated?: string; peerDependencies?: Record<string, string>; license?: string }>;
            license?: string;
            repository?: { url?: string } | string;
          };
          const distTags = json['dist-tags'] ?? {};
          const versionsObj = json.versions ?? {};
          const availableVersions = Object.keys(versionsObj);
          const enginesByVersion: Record<string, string | null> = {};
          const deprecatedByVersion: Record<string, string | null> = {};
          const peerDependenciesByVersion: Record<string, Record<string, string>> = {};
          for (const [v, meta] of Object.entries(versionsObj)) {
            enginesByVersion[v] = typeof meta.engines?.node === 'string' ? meta.engines.node : null;
            deprecatedByVersion[v] = typeof meta.deprecated === 'string' ? meta.deprecated : null;
            peerDependenciesByVersion[v] = meta.peerDependencies ?? {};
          }
          const latestVersion = distTags.latest ?? null;
          const stableVersions = availableVersions.filter((v) => !semver.prerelease(v)).sort(semver.rcompare);
          const meta: RegistryPackageMetadata = {
            name: pkgName,
            latestVersion,
            latestStableVersion: stableVersions[0] ?? latestVersion,
            availableVersions,
            distTags,
            enginesByVersion,
            deprecatedByVersion,
            peerDependenciesByVersion,
            license: typeof json.license === 'string' ? json.license : null,
            repositoryUrl: typeof json.repository === 'string' ? json.repository : (json.repository?.url ?? null),
          };
          cache.set(pkgName, meta);
          return meta;
        } catch (err) {
          lastErr = err;
          if (signal?.aborted) throw err;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
        }
      }
      if (lastErr) return null;
      return null;
    },
  };
}

function evaluateNodeCompatForVersion(
  enginesNode: string | null,
  compatRec: CompatRecord | undefined,
  major: number,
  isBrokenInTarget24: boolean,
): NodeCompatibilityStatus {
  if (enginesNode) {
    const range = semver.validRange(enginesNode);
    if (range) {
      if (!semver.intersects(range, `${major}.x`)) return 'incompatible';
      if (major !== 24) return 'verified-compatible';
    }
  }
  if (major === 24 && compatRec) {
    if (compatRec.node24Support === 'ok' || compatRec.node24Support === 'not-applicable') return 'verified-compatible';
    if (compatRec.node24Support === 'not-supported' || compatRec.node24Support === 'broken' || isBrokenInTarget24) return 'incompatible';
  }
  return 'unknown';
}

function selectCompatibleTargetVersion(
  installed: string | null,
  meta: RegistryPackageMetadata | null,
  targetMajor: number,
): string | null {
  if (!meta) return null;
  const candidates = meta.availableVersions
    .filter((v) => !semver.prerelease(v))
    .filter((v) => {
      if (installed && semver.valid(installed) && semver.lt(v, installed)) return false;
      const eng = meta.enginesByVersion[v];
      if (!eng) return false;
      const range = semver.validRange(eng);
      return range !== null && semver.intersects(range, `${targetMajor}.x`) && !meta.deprecatedByVersion[v];
    })
    .sort(semver.compare);
  return candidates[0] ?? null;
}

export async function analyzeEcosystemDependencies(
  projectDir: string,
  opts: EcosystemAnalysisOptions = {},
): Promise<EcosystemDependencyReport> {
  const absDir = path.resolve(projectDir);
  const fromMajor = opts.fromMajor ?? 18;
  const targetMajor = opts.targetMajor ?? TARGET_MAJOR;

  const graph = buildDependencyGraph(absDir);
  const nativeReport = classifyNativeModules(graph, targetMajor);
  const nativeByName = new Map(nativeReport.modules.map((m) => [m.name, m]));
  const upgradePlan = await planDependencyUpgrade(absDir, {
    fromMajor,
    toMajor: targetMajor,
    strategy: opts.strategy ?? 'recommended',
    ...(opts.bankingProfile ? { bankingProfile: true } : {}),
    ...(opts.compatFile ? { compatFile: opts.compatFile } : {}),
    ...(opts.advisoryDb ? { advisoryDb: opts.advisoryDb } : {}),
  });
  const compatDb = loadCompat(opts.compatFile);
  const compatMap = compatDb.index;
  const unusedDirectDeps = await findUnusedDirectDeps(absDir);
  const recByPkg = new Map(upgradePlan.recommendations.map((r) => [r.packageName, r]));

  const advisoryByPkg = new Map<string, string>();
  for (const adv of upgradePlan.advisories?.matches ?? []) {
    advisoryByPkg.set(adv.package, `${adv.id} (${adv.severity})`);
  }

  const peerImpactByPkg = new Map<string, string[]>();
  for (const pc of graph.peerConflicts) {
    const arr = peerImpactByPkg.get(pc.consumer) ?? [];
    arr.push(`${pc.peer}: ${pc.reason} (requires ${pc.requiredRange})`);
    peerImpactByPkg.set(pc.consumer, arr);
  }

  const packages: PackageEcosystemAssessment[] = [];
  for (const node of Object.values(graph.nodes).sort((a, b) => a.name.localeCompare(b.name))) {
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');

    const installedVersion = node.installedVersions[0] ?? null;
    const compatRec = compatMap.get(node.name);
    const planRec = recByPkg.get(node.name);
    const nativeRisk = nativeByName.get(node.name) ?? null;
    const securityRisk = advisoryByPkg.get(node.name) ?? null;
    const peerImpact = peerImpactByPkg.get(node.name) ?? [];
    const regMeta = opts.registryProvider
      ? await opts.registryProvider.getPackageMetadata(node.name, opts.signal)
      : null;
    const effectiveEnginesNode =
      node.enginesNode ?? (installedVersion ? regMeta?.enginesByVersion[installedVersion] ?? null : null);

    const brokenIn24 = planRec?.action === 'replace' || compatRec?.node24Support === 'broken' || compatRec?.node24Support === 'not-supported';
    const nodeMatrix: Record<number, NodeCompatibilityStatus> = {};
    for (const m of NODE_MAJORS) {
      nodeMatrix[m] = evaluateNodeCompatForVersion(effectiveEnginesNode, compatRec, m, m === 24 && brokenIn24);
    }
    const currentNodeCompat = nodeMatrix[fromMajor] ?? evaluateNodeCompatForVersion(effectiveEnginesNode, compatRec, fromMajor, false);
    const targetNodeCompat = nodeMatrix[targetMajor] ?? evaluateNodeCompatForVersion(effectiveEnginesNode, compatRec, targetMajor, brokenIn24);

    const candidateFromReg = selectCompatibleTargetVersion(installedVersion, regMeta, targetMajor);
    const recommendedVersion = candidateFromReg ?? planRec?.recommendedTarget ?? null;
    const introducedByPaths = node.dependencyType === 'transitive' ? findWhyPaths(absDir, node.name) : [];

    let category: RecommendationCategory = 'unknown-compatibility';
    let breakingChangeRisk: PackageEcosystemAssessment['breakingChangeRisk'] = 'unknown';

    if (planRec?.action === 'replace' || planRec?.action === 'manual-review' || nativeRisk?.abiKind === 'v8-abi') {
      category = 'manual-review-required';
      breakingChangeRisk = 'high';
    } else if (targetNodeCompat === 'incompatible') {
      category = 'runtime-compat-required';
      breakingChangeRisk = 'high';
    } else if (recommendedVersion && installedVersion && semver.valid(recommendedVersion) && semver.valid(installedVersion)) {
      const diff = semver.diff(installedVersion, recommendedVersion);
      if (diff === 'major' || diff === 'premajor') {
        category = 'major-upgrade';
        breakingChangeRisk = 'high';
      } else if (diff === 'minor' || diff === 'preminor') {
        category = 'minor-upgrade';
        breakingChangeRisk = 'low';
      } else if (diff === 'patch' || diff === 'prepatch') {
        category = 'safe-patch';
        breakingChangeRisk = 'none';
      } else {
        category = targetNodeCompat === 'verified-compatible' ? 'no-upgrade-required' : 'unknown-compatibility';
        breakingChangeRisk = 'none';
      }
    } else if (targetNodeCompat === 'verified-compatible' && !securityRisk && peerImpact.length === 0) {
      category = 'no-upgrade-required';
      breakingChangeRisk = 'none';
    } else if (planRec?.action === 'upgrade') {
      category = 'major-upgrade';
      breakingChangeRisk = 'medium';
    }

    const evidenceSources: string[] = [];
    if (node.enginesNode) evidenceSources.push(`engines.node:${node.enginesNode}`);
    if (compatRec) evidenceSources.push(`data/dependency-compat.json#${node.name}`);
    if (regMeta) evidenceSources.push('registry-metadata');
    if (nativeRisk) evidenceSources.push(`native:${nativeRisk.abiKind}`);
    if (securityRisk) evidenceSources.push(`advisory:${securityRisk}`);

    const signalClass: 'evaluated' | 'signalled' | 'not-evaluated' =
      targetNodeCompat !== 'unknown'
        ? 'evaluated'
        : node.enginesNode || nativeRisk || peerImpact.length > 0 || node.dependencyType === 'optional'
          ? 'signalled'
          : 'not-evaluated';

    const explanation = planRec?.reason
      ?? (targetNodeCompat === 'incompatible'
        ? `${node.name}@${installedVersion ?? 'unknown'} does not support Node ${targetMajor} (engines.node: ${node.enginesNode ?? 'none'}).`
        : targetNodeCompat === 'verified-compatible'
          ? `${node.name} has verified compatibility evidence for Node ${targetMajor}.`
          : `Compatibility of ${node.name} on Node ${targetMajor} is unverified (missing engines.node and empirical evidence).`);

    packages.push({
      name: node.name,
      dependencyType: node.dependencyType,
      installedVersion,
      declaredRange: node.declaredRange,
      latestVersion: regMeta?.latestVersion ?? null,
      recommendedVersion,
      currentNodeCompat,
      targetNodeCompat,
      nodeMatrix,
      category,
      breakingChangeRisk,
      peerDependencyImpact: peerImpact,
      nativeAddonRisk: nativeRisk,
      securityRisk,
      introducedByPaths,
      explanation,
      evidenceSources,
      offlineSignals: {
        enginesNode: node.enginesNode ?? null,
        hasInstallScript: Boolean(nativeRisk),
        nativeHint: nativeRisk?.abiKind ?? null,
        optional: node.dependencyType === 'optional',
        signalClass,
      },
    });
  }

  const issues: string[] = [];
  if (graph.missingFromLockfile.length > 0) issues.push(`${graph.missingFromLockfile.length} direct dependencies missing from lockfile`);
  if (graph.duplicates.length > 0) issues.push(`${graph.duplicates.length} duplicated dependency versions`);
  if (graph.peerConflicts.length > 0) issues.push(`${graph.peerConflicts.length} peer dependency conflicts`);
  if (graph.cycles.length > 0) issues.push(`${graph.cycles.length} dependency cycles`);
  if (graph.nonRegistrySpecifiers.length > 0) issues.push(`${graph.nonRegistrySpecifiers.length} non-registry specifiers (git/file/link)`);

  const lockfileHealth: LockfileHealthReport = {
    packageManager: graph.packageManager,
    lockfileVersion: graph.lockfileVersion,
    consistent: graph.missingFromLockfile.length === 0 && graph.peerConflicts.length === 0,
    missingFromLockfile: graph.missingFromLockfile.map((m) => m.name),
    duplicates: graph.duplicates,
    peerConflicts: graph.peerConflicts,
    cycles: graph.cycles,
    nonRegistrySpecifiers: graph.nonRegistrySpecifiers,
    unusedDirectDeps,
    issues,
  };

  const priorityRank: Record<RecommendationCategory, number> = {
    'manual-review-required': 1,
    'runtime-compat-required': 2,
    'major-upgrade': 3,
    'minor-upgrade': 4,
    'safe-patch': 5,
    'unknown-compatibility': 6,
    'no-upgrade-required': 7,
  };

  const upgradeOrder = packages
    .filter((p) => p.category !== 'no-upgrade-required' && p.category !== 'unknown-compatibility')
    .sort((a, b) => priorityRank[a.category] - priorityRank[b.category] || a.name.localeCompare(b.name))
    .map((p) => p.name);

  const manualReviewRequired = packages
    .filter((p) => p.category === 'manual-review-required')
    .map((p) => p.name);

  const pmCmd = graph.packageManager === 'pnpm'
    ? 'pnpm install --ignore-scripts'
    : graph.packageManager === 'yarn'
      ? 'yarn install --ignore-scripts'
      : graph.packageManager === 'npm'
        ? 'npm install --ignore-scripts'
        : null;

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    targetMajor,
    offlineMode: !opts.registryProvider,
    lockfileHealth,
    packages,
    upgradeOrder,
    manualReviewRequired,
    upgradePlan,
    recommendedPmCommand: upgradeOrder.length > 0 ? pmCmd : null,
    summary: {
      totalPackages: packages.length,
      verifiedCompatible: packages.filter((p) => p.targetNodeCompat === 'verified-compatible').length,
      incompatible: packages.filter((p) => p.targetNodeCompat === 'incompatible').length,
      unknownCompatibility: packages.filter((p) => p.targetNodeCompat === 'unknown').length,
      nativeModules: nativeReport.modules.length,
      safeOrMinorUpgrades: packages.filter((p) => p.category === 'safe-patch' || p.category === 'minor-upgrade').length,
      majorOrManualRequired: packages.filter((p) => p.category === 'major-upgrade' || p.category === 'runtime-compat-required' || p.category === 'manual-review-required').length,
    },
    coverage: {
      totalLocked: packages.length,
      evaluated: packages.filter((p) => p.offlineSignals?.signalClass === 'evaluated').length,
      signalled: packages.filter((p) => p.offlineSignals?.signalClass === 'signalled').length,
      notEvaluated: packages.filter((p) => p.offlineSignals?.signalClass === 'not-evaluated').length,
      notEvaluatedDirectDeps: packages
        .filter((p) => p.offlineSignals?.signalClass === 'not-evaluated' && p.dependencyType !== 'transitive')
        .map((p) => p.name),
    },
  };
}
