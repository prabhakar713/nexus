/**
 * Advanced Dependency Intelligence (Phase 4).
 *
 * Aggregates `buildDependencyGraph`, `planDependencyUpgrade`, `advisories`,
 * and `detectFrameworksAndTooling` to classify every package into 5 actionable buckets:
 *   - blocking
 *   - upgradeRequired
 *   - replacementRequired
 *   - breakingChanges
 *   - noCompatibleTarget
 */

import path from 'node:path';
import { buildDependencyGraph, type DependencyGraphReport } from './graph.js';
import {
  planDependencyUpgrade,
  type DepsUpgradePlan,
  type UpgradeRecommendation,
  type UpgradeStrategy,
} from './planner.js';
import { detectFrameworksAndTooling, type FrameworksReport } from './frameworks.js';

export interface DependencyIntelEntry {
  name: string;
  currentVersion: string | null;
  targetVersion: string | null;
  dependencyType: string;
  reasons: string[];
  advisoriesCount: number;
  isNative: boolean;
  deprecated: boolean;
  hasExportsMap: boolean;
}

export interface DependencyIntelligenceReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  packageManager: string;
  totalPackages: number;
  blocking: DependencyIntelEntry[];
  upgradeRequired: DependencyIntelEntry[];
  replacementRequired: DependencyIntelEntry[];
  breakingChanges: DependencyIntelEntry[];
  noCompatibleTarget: DependencyIntelEntry[];
  graph: DependencyGraphReport;
  plan: DepsUpgradePlan;
  frameworks: FrameworksReport;
}

const REPLACEMENT_HINTS: Record<string, string> = {
  request: 'Use native fetch() (Node 18+) or undici.',
  'node-fetch': 'Use native global fetch() in Node 18+ / 24.',
  mkdirp: 'Use fs.mkdirSync(dir, { recursive: true }) / fs.promises.mkdir.',
  rimraf: 'Use fs.rmSync(path, { recursive: true, force: true }) (Node 14.14+).',
  'cross-fetch': 'Use native global fetch() in Node 18+ / 24.',
  querystring: 'Use global URLSearchParams.',
};

export async function analyzeDependencyIntelligence(
  dir: string,
  fromMajor = 18,
  toMajor = 24,
  opts: { strategy?: UpgradeStrategy; bankingProfile?: boolean; advisoryDb?: string } = {},
): Promise<DependencyIntelligenceReport> {
  const absDir = path.resolve(dir);
  const graph = buildDependencyGraph(absDir);
  const plan = await planDependencyUpgrade(absDir, {
    fromMajor,
    toMajor,
    strategy: opts.strategy ?? 'recommended',
    bankingProfile: opts.bankingProfile,
    advisoryDb: opts.advisoryDb,
  });
  const frameworks = await detectFrameworksAndTooling(absDir, fromMajor, toMajor, graph);

  const advisoriesByPkg = new Map<string, number>();
  for (const adv of plan.advisories?.matches ?? []) {
    advisoriesByPkg.set(adv.package, (advisoriesByPkg.get(adv.package) ?? 0) + 1);
  }

  const nativeSet = new Set(plan.nativeModules.modules.map((m) => m.name));
  const recByPkg = new Map<string, UpgradeRecommendation>(
    plan.recommendations.map((r) => [r.packageName, r]),
  );

  const blocking: DependencyIntelEntry[] = [];
  const upgradeRequired: DependencyIntelEntry[] = [];
  const replacementRequired: DependencyIntelEntry[] = [];
  const breakingChanges: DependencyIntelEntry[] = [];
  const noCompatibleTarget: DependencyIntelEntry[] = [];

  for (const [name, node] of Object.entries(graph.nodes)) {
    const rec = recByPkg.get(name);
    const advCount = advisoriesByPkg.get(name) ?? 0;
    const isNative = nativeSet.has(name);
    const deprecated = Boolean(node.deprecated) || Boolean(REPLACEMENT_HINTS[name]);
    const hasExportsMap = (node.exportsSubpaths?.length ?? 0) > 0;
    const curVer = node.installedVersions[0] ?? node.declaredRange ?? null;
    const targetVer = rec?.recommendedTarget ?? null;

    const entry: DependencyIntelEntry = {
      name,
      currentVersion: curVer,
      targetVersion: targetVer,
      dependencyType: node.dependencyType,
      reasons: [],
      advisoriesCount: advCount,
      isNative,
      deprecated,
      hasExportsMap,
    };

    if (rec?.action === 'manual-review' || rec?.action === 'rebuild-native') {
      entry.reasons.push(rec.reason);
      if (rec.reason.toLowerCase().includes('no compatible') || rec.reason.toLowerCase().includes('blocker')) {
        noCompatibleTarget.push(entry);
      } else {
        blocking.push(entry);
      }
    }
    if (rec?.action === 'upgrade') {
      entry.reasons.push(rec.reason);
      upgradeRequired.push(entry);
      if (rec.priority === 'critical' || rec.priority === 'high') {
        breakingChanges.push({ ...entry, reasons: [...entry.reasons, 'Major/high-priority upgrade required'] });
      }
    }
    if (rec?.action === 'replace' || REPLACEMENT_HINTS[name] || node.deprecated) {
      replacementRequired.push({
        ...entry,
        reasons: [
          ...entry.reasons,
          rec?.replacement
            ? `Replace with ${rec.replacement}`
            : REPLACEMENT_HINTS[name] ?? 'Package is marked deprecated in lockfile/manifest',
        ],
      });
    }
  }

  for (const fw of frameworks.detected) {
    if (fw.status !== 'compatible' && !breakingChanges.some((b) => b.name === fw.packageName)) {
      const node = graph.nodes[fw.packageName];
      breakingChanges.push({
        name: fw.packageName,
        currentVersion: fw.installedVersion,
        targetVersion: null,
        dependencyType: node?.dependencyType ?? 'prod',
        reasons: [fw.compatibilityNote],
        advisoriesCount: advisoriesByPkg.get(fw.packageName) ?? 0,
        isNative: nativeSet.has(fw.packageName),
        deprecated: Boolean(node?.deprecated),
        hasExportsMap: (node?.exportsSubpaths?.length ?? 0) > 0,
      });
    }
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    packageManager: graph.packageManager,
    totalPackages: Object.keys(graph.nodes).length,
    blocking,
    upgradeRequired,
    replacementRequired,
    breakingChanges,
    noCompatibleTarget,
    graph,
    plan,
    frameworks,
  };
}
