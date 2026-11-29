/**
 * Strategy-Driven Dependency & Framework Upgrade Planner (Prompt 5 Sections 6, 10, 11, 13, 14).
 *
 * Orchestrates:
 *   - buildDependencyGraph()       — graph, duplicates, peer conflicts, cycles, missing entries
 *   - analyseLockfile()            — dependency-compat.json verdicts (blocker/replace/upgrade/verify)
 *   - classifyNativeModules()      — N-API vs V8 ABI native modules
 *   - detectFrameworksAndTooling() — Express/Fastify/NestJS/TS/Jest/Webpack analysis + recipe links
 *   - checkAdvisories()            — optional offline OSV security advisories
 *   - evaluateBankingProfile()     — optional enterprise banking approval gates
 *
 * Always dry-run and read-only: never executes npm install or writes package.json.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { analyseLockfile, type DepsReport } from '../commands/deps.js';
import { checkAdvisories, type AdvisoriesReport } from '../core/advisories.js';
import { buildDependencyGraph, impactOf, type DependencyGraphReport } from './graph.js';
import { classifyNativeModules, type NativeModuleReport } from './native.js';
import { detectFrameworksAndTooling, type FrameworksReport } from './frameworks.js';
import { evaluateBankingProfile, type BankingProfileReport } from './banking-profile.js';

export type UpgradeStrategy = 'minimal' | 'recommended' | 'comprehensive' | 'security';

export interface DepsPlanOptions {
  fromMajor: number;
  toMajor: number;
  strategy?: UpgradeStrategy;
  advisoryDb?: string;
  compatFile?: string;
  bankingProfile?: boolean;
}

export interface UpgradeRecommendation {
  packageName: string;
  currentVersion: string | null;
  declaredRange: string | null;
  action: 'upgrade' | 'replace' | 'rebuild-native' | 'verify' | 'manual-review';
  recommendedTarget: string | null;
  replacement: string | null;
  reason: string;
  transitiveImpact: string[];
  linkedRecipes: string[];
  requiresApproval: boolean;
  priority: 'critical' | 'high' | 'medium' | 'low';
}

export interface DepsUpgradePlan {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  strategy: UpgradeStrategy;
  graphSummary: {
    totalPackages: number;
    duplicates: number;
    peerConflicts: number;
    cycles: number;
    missingFromLockfile: number;
    nonRegistrySpecifiers: number;
  };
  frameworks: FrameworksReport;
  nativeModules: NativeModuleReport;
  bankingProfile: BankingProfileReport | null;
  advisories: AdvisoriesReport | null;
  recommendations: UpgradeRecommendation[];
  approvalGates: string[];
  dryRunManifestPatch: {
    enginesNode: string;
    proposedDependencies: Record<string, string>;
  };
}

export async function planDependencyUpgrade(dir: string, opts: DepsPlanOptions): Promise<DepsUpgradePlan> {
  const absDir = path.resolve(dir);
  const strategy: UpgradeStrategy = opts.strategy ?? 'recommended';

  const graph: DependencyGraphReport = buildDependencyGraph(absDir);
  const nativeModules = classifyNativeModules(graph, opts.toMajor);
  const frameworks = await detectFrameworksAndTooling(absDir, opts.fromMajor, opts.toMajor, graph);
  const bankingProfile = opts.bankingProfile ? evaluateBankingProfile(graph) : null;

  const hasLockfile =
    existsSync(path.join(absDir, 'package-lock.json')) ||
    existsSync(path.join(absDir, 'yarn.lock')) ||
    existsSync(path.join(absDir, 'pnpm-lock.yaml'));

  let lockReport: DepsReport | null = null;
  if (hasLockfile) {
    try {
      lockReport = analyseLockfile(absDir, opts.toMajor, opts.compatFile ? { compatFile: opts.compatFile } : {});
    } catch {
      lockReport = null;
    }
  }

  let advisories: AdvisoriesReport | null = null;
  if (opts.advisoryDb && hasLockfile) {
    try {
      advisories = checkAdvisories(absDir, opts.advisoryDb);
    } catch {
      advisories = null;
    }
  }

  const recommendations: UpgradeRecommendation[] = [];
  const seenRecs = new Set<string>();
  const approvalGates: string[] = [];
  const proposedDependencies: Record<string, string> = {};

  // 1. Findings from dependency-compat.json (if lockReport evaluated)
  if (lockReport?.compat.findings) {
    for (const f of lockReport.compat.findings) {
      if (f.verdict === 'supported' || f.verdict === 'unknown-package') continue;
      const key = `${f.package}:${f.verdict}`;
      if (seenRecs.has(key)) continue;
      seenRecs.add(key);

      const action: UpgradeRecommendation['action'] =
        f.verdict === 'replace' ? 'replace'
        : f.verdict === 'upgrade' ? 'upgrade'
        : f.verdict === 'blocker' ? 'manual-review'
        : 'verify';

      const node = graph.nodes[f.package];
      const requiresApproval = f.verdict === 'replace' || f.verdict === 'blocker' || strategy === 'minimal';
      if (requiresApproval) approvalGates.push(`Approve ${f.verdict} decision for ${f.package}`);

      const targetVersion = f.verdict === 'upgrade' ? (f.action ?? null) : null;
      if (targetVersion && /^[\^~>=<]*\d+\.\d+\.\d+/.test(targetVersion) && !proposedDependencies[f.package]) {
        proposedDependencies[f.package] = targetVersion;
      }

      recommendations.push({
        packageName: f.package,
        currentVersion: f.version,
        declaredRange: node?.declaredRange ?? null,
        action,
        recommendedTarget: targetVersion,
        replacement: f.verdict === 'replace' ? (f.action ?? null) : null,
        reason: f.reason,
        transitiveImpact: impactOf(graph, f.package),
        linkedRecipes: [],
        requiresApproval,
        priority: f.verdict === 'blocker' ? 'critical' : f.verdict === 'replace' || f.verdict === 'upgrade' ? 'high' : 'medium',
      });
    }
  }

  // 2. Security advisories (especially prioritized under 'security' strategy)
  if (advisories) {
    for (const m of advisories.matches) {
      const key = `adv:${m.package}`;
      if (seenRecs.has(key)) continue;
      seenRecs.add(key);
      const node = graph.nodes[m.package];
      recommendations.push({
        packageName: m.package,
        currentVersion: m.installedVersion,
        declaredRange: node?.declaredRange ?? null,
        action: m.fixedVersion ? 'upgrade' : 'manual-review',
        recommendedTarget: m.fixedVersion ?? null,
        replacement: null,
        reason: `Security advisory ${m.id} (${m.severity}): ${m.summary}`,
        transitiveImpact: impactOf(graph, m.package),
        linkedRecipes: [],
        requiresApproval: true,
        priority: m.severity === 'critical' ? 'critical' : 'high',
      });
      if (m.fixedVersion) proposedDependencies[m.package] = `^${m.fixedVersion}`;
      approvalGates.push(`Approve security remediation for ${m.package} (${m.id})`);
    }
  }

  // 3. Native module rebuild / verification recommendations
  for (const nm of nativeModules.modules) {
    const key = `native:${nm.name}`;
    if (seenRecs.has(key)) continue;
    seenRecs.add(key);
    recommendations.push({
      packageName: nm.name,
      currentVersion: nm.version,
      declaredRange: graph.nodes[nm.name]?.declaredRange ?? null,
      action: 'rebuild-native',
      recommendedTarget: null,
      replacement: null,
      reason: nm.action,
      transitiveImpact: impactOf(graph, nm.name),
      linkedRecipes: [],
      requiresApproval: nm.abiKind === 'v8-abi',
      priority: nm.abiKind === 'v8-abi' ? 'high' : 'medium',
    });
    if (nm.abiKind === 'v8-abi') approvalGates.push(`Confirm native rebuild / vendor support for ${nm.name}`);
  }

  // 4. Framework upgrade recommendations (only when upgrade-recommended or comprehensive strategy)
  let fastifyUpgradeRecommended = false;
  for (const fw of frameworks.detected) {
    if (fw.status === 'compatible') continue;
    if (strategy === 'minimal' && fw.status !== 'upgrade-recommended') continue;
    const key = `fw:${fw.packageName}`;
    if (seenRecs.has(key)) continue;
    seenRecs.add(key);

    if (fw.packageName === 'fastify' && fw.status === 'upgrade-recommended') {
      fastifyUpgradeRecommended = true;
    }

    recommendations.push({
      packageName: fw.packageName,
      currentVersion: fw.installedVersion,
      declaredRange: fw.declaredRange,
      action: fw.status === 'upgrade-recommended' ? 'upgrade' : 'verify',
      recommendedTarget: null,
      replacement: null,
      reason: fw.compatibilityNote,
      transitiveImpact: impactOf(graph, fw.packageName),
      linkedRecipes: fw.linkedRecipes,
      requiresApproval: true,
      priority: fw.status === 'upgrade-recommended' ? 'medium' : 'low',
    });
  }

  // 4b. Paired @fastify/* official plugin alignment when Fastify 4 -> 5 is recommended
  if (fastifyUpgradeRecommended) {
    const fastifyPlugins = new Set([
      '@fastify/cors',
      '@fastify/helmet',
      '@fastify/jwt',
      '@fastify/cookie',
      '@fastify/swagger',
      '@fastify/static',
      '@fastify/sensible',
      '@fastify/rate-limit',
    ]);
    for (const node of Object.values(graph.nodes)) {
      if (!fastifyPlugins.has(node.name)) continue;
      const key = `fw-plugin:${node.name}`;
      if (seenRecs.has(key)) continue;
      seenRecs.add(key);
      recommendations.push({
        packageName: node.name,
        currentVersion: node.installedVersions[0] ?? null,
        declaredRange: node.declaredRange,
        action: 'upgrade',
        recommendedTarget: 'Fastify 5 compatible major',
        replacement: null,
        reason: `Paired Fastify 5 plugin upgrade: align ${node.name} with Fastify v5 peerDependency.`,
        transitiveImpact: impactOf(graph, node.name),
        linkedRecipes: ['nexus.fastify-5'],
        requiresApproval: true,
        priority: 'medium',
      });
    }
  }

  // 5. Banking approval gates
  if (bankingProfile) {
    for (const hit of bankingProfile.hits) {
      approvalGates.push(`Domain-owner approval (${hit.domain}): ${hit.packageName}`);
    }
  }

  // 6. Peer conflict gates
  for (const pc of graph.peerConflicts) {
    approvalGates.push(`Resolve peer dependency conflict: ${pc.consumer} requires ${pc.peer}@${pc.requiredRange} (installed: ${pc.installedVersion ?? 'missing'})`);
  }

  const pkgJsonPath = path.join(absDir, 'package.json');
  let currentEngines = `>=${opts.fromMajor}`;
  if (existsSync(pkgJsonPath)) {
    try {
      const pj = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as { engines?: { node?: string } };
      if (pj.engines?.node) currentEngines = pj.engines.node;
    } catch {
      void currentEngines;
    }
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor: opts.fromMajor,
    toMajor: opts.toMajor,
    strategy,
    graphSummary: {
      totalPackages: Object.keys(graph.nodes).length,
      duplicates: graph.duplicates.length,
      peerConflicts: graph.peerConflicts.length,
      cycles: graph.cycles.length,
      missingFromLockfile: graph.missingFromLockfile.length,
      nonRegistrySpecifiers: graph.nonRegistrySpecifiers.length,
    },
    frameworks,
    nativeModules,
    bankingProfile,
    advisories,
    recommendations,
    approvalGates: [...new Set(approvalGates)],
    dryRunManifestPatch: {
      enginesNode: `>=${opts.toMajor}`,
      proposedDependencies,
    },
  };
}
