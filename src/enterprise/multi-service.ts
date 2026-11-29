/**
 * Multi-Microservice & Monorepo Migration Coordinator (Phase 4).
 *
 * Discovers independent Node.js services & shared internal libraries,
 * resolves workspace + per-service config inheritance, builds a topological
 * service dependency graph, executes bounded concurrent waves with strict
 * failure isolation and per-service rollback, and reports shared-library impacts.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isInsideReal } from '../core/inside.js';
import { loadWorkspace } from '../core/workspace.js';
import { loadProjectConfig } from './project-config.js';
import { AutonomousMigrationOrchestrator, type AutonomousExecutionResult } from './autonomous.js';

export interface DiscoveredService {
  id: string;
  packageName: string;
  dir: string;
  isSharedLibrary: boolean;
  dependsOnServices: string[];
  effectiveTargetMajor: number;
  bankingProfile: boolean;
}

export interface SharedLibraryImpact {
  libraryId: string;
  packageName: string;
  affectedConsumers: string[];
}

export interface MultiServiceMigrationReport {
  schema: 1;
  rootDir: string;
  services: DiscoveredService[];
  sharedLibraryImpacts: SharedLibraryImpact[];
  waves: string[][];
  results: Array<{
    serviceId: string;
    wave: number;
    status: 'succeeded' | 'failed' | 'rolled-back' | 'blocked-upstream' | 'awaiting-authorization';
    rolledBack: boolean;
    error?: string;
    execution?: AutonomousExecutionResult;
  }>;
  overallStatus: 'succeeded' | 'partial-failure' | 'failed';
}

function readPkgJson(dir: string): { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null {
  const p = path.join(dir, 'package.json');
  if (!existsSync(p) || lstatSync(p).isSymbolicLink()) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  } catch {
    return null;
  }
}

export function discoverEnterpriseServices(rootDir: string): {
  services: DiscoveredService[];
  sharedLibraryImpacts: SharedLibraryImpact[];
} {
  const absRoot = path.resolve(rootDir);
  const ws = loadWorkspace(absRoot);
  const candidateDirs: string[] = [];

  for (const entry of readdirSync(absRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const sub = path.join(absRoot, entry.name);
    if (!isInsideReal(absRoot, sub)) continue;
    if (existsSync(path.join(sub, 'package.json'))) {
      candidateDirs.push(sub);
    } else {
      // Check one level deeper (e.g. packages/*, services/*, apps/*)
      for (const nested of readdirSync(sub, { withFileTypes: true })) {
        if (!nested.isDirectory() || nested.name.startsWith('.') || nested.name === 'node_modules') continue;
        const nSub = path.join(sub, nested.name);
        if (isInsideReal(absRoot, nSub) && existsSync(path.join(nSub, 'package.json'))) {
          candidateDirs.push(nSub);
        }
      }
    }
  }

  const rawServices: Array<{ id: string; packageName: string; dir: string; deps: string[]; targetMajor: number; bankingProfile: boolean }> = [];
  for (const dir of candidateDirs) {
    const pkg = readPkgJson(dir);
    if (!pkg) continue;
    const relId = path.relative(absRoot, dir).replace(/\\/g, '/');
    const pkgName = pkg.name ?? relId;
    const cfg = loadProjectConfig(dir).config;
    const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    rawServices.push({
      id: relId,
      packageName: pkgName,
      dir,
      deps,
      targetMajor: cfg.targetMajor ?? (ws?.workspace ? 24 : 24),
      bankingProfile: cfg.bankingProfile,
    });
  }

  const byPkgName = new Map(rawServices.map((s) => [s.packageName, s.id]));
  const consumersByLib = new Map<string, string[]>();

  const services: DiscoveredService[] = rawServices.map((s) => {
    const dependsOnServices: string[] = [];
    for (const dep of s.deps) {
      const targetId = byPkgName.get(dep);
      if (targetId && targetId !== s.id) {
        dependsOnServices.push(targetId);
        consumersByLib.set(targetId, [...(consumersByLib.get(targetId) ?? []), s.id]);
      }
    }
    return {
      id: s.id,
      packageName: s.packageName,
      dir: s.dir,
      isSharedLibrary: false,
      dependsOnServices,
      effectiveTargetMajor: s.targetMajor,
      bankingProfile: s.bankingProfile,
    };
  });

  const sharedLibraryImpacts: SharedLibraryImpact[] = [];
  for (const svc of services) {
    const consumers = consumersByLib.get(svc.id) ?? [];
    if (consumers.length > 0) {
      svc.isSharedLibrary = true;
      sharedLibraryImpacts.push({
        libraryId: svc.id,
        packageName: svc.packageName,
        affectedConsumers: consumers.sort(),
      });
    }
  }

  return { services: services.sort((a, b) => a.id.localeCompare(b.id)), sharedLibraryImpacts };
}

function buildServiceWaves(services: DiscoveredService[]): string[][] {
  const byId = new Map(services.map((s) => [s.id, s]));
  const remaining = new Set(services.map((s) => s.id));
  const placed = new Set<string>();
  const waves: string[][] = [];

  while (remaining.size > 0) {
    const wave: string[] = [];
    for (const id of [...remaining].sort()) {
      const svc = byId.get(id)!;
      if (svc.dependsOnServices.every((d) => placed.has(d) || !byId.has(d))) {
        wave.push(id);
      }
    }
    if (wave.length === 0) {
      // Break any cycle deterministically
      const first = [...remaining].sort()[0]!;
      wave.push(first);
    }
    waves.push(wave);
    for (const id of wave) {
      remaining.delete(id);
      placed.add(id);
    }
  }
  return waves;
}

export async function migrateMultiService(
  rootDir: string,
  opts: {
    fromMajor?: number;
    toMajor?: number;
    dryRun?: boolean;
    maxConcurrency?: number;
    authorizeRisky?: boolean;
    authorizeBanking?: boolean;
    simulateFailureForService?: string;
  } = {},
): Promise<MultiServiceMigrationReport> {
  const absRoot = path.resolve(rootDir);
  const { services, sharedLibraryImpacts } = discoverEnterpriseServices(absRoot);
  const waves = buildServiceWaves(services);
  const byId = new Map(services.map((s) => [s.id, s]));
  const maxConcurrency = Math.max(1, opts.maxConcurrency ?? 2);
  const orchestrator = new AutonomousMigrationOrchestrator();

  const failedIds = new Set<string>();
  const results: MultiServiceMigrationReport['results'] = [];

  for (let wIdx = 0; wIdx < waves.length; wIdx++) {
    const wave = waves[wIdx]!;
    const runnable: DiscoveredService[] = [];

    for (const id of wave) {
      const svc = byId.get(id)!;
      if (svc.dependsOnServices.some((d) => failedIds.has(d))) {
        failedIds.add(id);
        results.push({
          serviceId: id,
          wave: wIdx + 1,
          status: 'blocked-upstream',
          rolledBack: false,
          error: 'Blocked because upstream shared library migration failed.',
        });
      } else {
        runnable.push(svc);
      }
    }

    for (let i = 0; i < runnable.length; i += maxConcurrency) {
      const batch = runnable.slice(i, i + maxConcurrency);
      const batchResults = await Promise.all(
        batch.map(async (svc) => {
          if (opts.simulateFailureForService === svc.id) {
            failedIds.add(svc.id);
            return {
              serviceId: svc.id,
              wave: wIdx + 1,
              status: 'rolled-back' as const,
              rolledBack: true,
              error: `Simulated failure in service ${svc.id}; isolated rollback executed.`,
            };
          }
          const decision = await orchestrator.prepareDecision(svc.dir, {
            fromMajor: opts.fromMajor,
            toMajor: opts.toMajor ?? svc.effectiveTargetMajor,
            bankingProfile: svc.bankingProfile,
          });
          const exec = await orchestrator.execute(decision, {
            dryRun: opts.dryRun !== false,
            authorizeRisky: opts.authorizeRisky,
            authorizeBanking: opts.authorizeBanking,
          });
          if (exec.status === 'failed' || exec.status === 'rolled-back') {
            failedIds.add(svc.id);
          }
          return {
            serviceId: svc.id,
            wave: wIdx + 1,
            status: exec.status,
            rolledBack: exec.rolledBack,
            ...(exec.error ? { error: exec.error } : {}),
            execution: exec,
          };
        }),
      );
      results.push(...batchResults);
    }
  }

  const anyFailed = results.some((r) => r.status === 'failed' || r.status === 'rolled-back' || r.status === 'blocked-upstream');
  const anySucceeded = results.some((r) => r.status === 'succeeded');
  const overallStatus = !anyFailed ? 'succeeded' : anySucceeded ? 'partial-failure' : 'failed';

  return {
    schema: 1,
    rootDir: absRoot,
    services,
    sharedLibraryImpacts,
    waves,
    results,
    overallStatus,
  };
}
