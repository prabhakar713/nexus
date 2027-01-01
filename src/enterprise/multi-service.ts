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
import fg from 'fast-glob';
import { isInsideReal } from '../core/inside.js';
import { loadWorkspace } from '../core/workspace.js';
import { readWorkspacePatterns } from '../core/workspaces.js';
import { loadProjectConfig } from './project-config.js';
import { AutonomousMigrationOrchestrator, type AutonomousExecutionResult } from './autonomous.js';

export interface EnterpriseComponentInventory {
  name: string;
  path: string;
  relPath: string;
  kind: 'service' | 'shared-library' | 'frontend' | 'monorepo-root';
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'unknown';
  currentNodeVersion: string | null;
  targetNodeVersion: number;
  frameworks: string[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  lockfile: string | null;
  workspaceRelationships: string[];
  infrastructureIntegrations: string[];
}

export interface EnterpriseProjectInventory {
  schema: 1;
  rootDir: string;
  isMonorepo: boolean;
  workspacePatterns: string[];
  components: EnterpriseComponentInventory[];
}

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
    status: 'previewed' | 'succeeded' | 'failed' | 'rolled-back' | 'blocked-upstream' | 'awaiting-authorization';
    rolledBack: boolean;
    error?: string;
    execution?: AutonomousExecutionResult;
  }>;
  overallStatus: 'previewed' | 'awaiting-authorization' | 'succeeded' | 'partial-failure' | 'failed';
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

function readFullPkgJson(dir: string): {
  name?: string;
  private?: boolean;
  engines?: { node?: string };
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
} | null {
  const p = path.join(dir, 'package.json');
  if (!existsSync(p) || lstatSync(p).isSymbolicLink()) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as {
      name?: string;
      private?: boolean;
      engines?: { node?: string };
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  } catch {
    return null;
  }
}

function detectPackageManager(dir: string, fallbackDir?: string): { pm: 'npm' | 'yarn' | 'pnpm' | 'unknown'; lockfile: string | null } {
  for (const base of fallbackDir ? [dir, fallbackDir] : [dir]) {
    if (existsSync(path.join(base, 'pnpm-lock.yaml'))) return { pm: 'pnpm', lockfile: path.join(base, 'pnpm-lock.yaml') };
    if (existsSync(path.join(base, 'yarn.lock'))) return { pm: 'yarn', lockfile: path.join(base, 'yarn.lock') };
    if (existsSync(path.join(base, 'package-lock.json'))) return { pm: 'npm', lockfile: path.join(base, 'package-lock.json') };
  }
  return { pm: 'unknown', lockfile: null };
}

function detectCurrentNodeVersion(dir: string, pkgEnginesNode?: string): string | null {
  if (pkgEnginesNode) return pkgEnginesNode;
  for (const f of ['.nvmrc', '.node-version']) {
    const p = path.join(dir, f);
    if (existsSync(p) && !lstatSync(p).isSymbolicLink()) {
      const v = readFileSync(p, 'utf8').trim();
      if (v) return v;
    }
  }
  return null;
}

const KNOWN_FRAMEWORK_KEYS = ['express', '@nestjs/core', 'fastify', 'koa', 'next', 'react', 'vue', '@hapi/hapi'];

export function discoverEnterpriseInventory(rootDir: string, targetMajor = 24): EnterpriseProjectInventory {
  const absRoot = path.resolve(rootDir);
  const wsPatterns = readWorkspacePatterns(absRoot).patterns;
  const manifestPaths = fg.sync(['**/package.json'], {
    cwd: absRoot,
    ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/.next/**', '**/coverage/**', '**/.turbo/**', '**/.cache/**'],
    onlyFiles: true,
    followSymbolicLinks: false,
  }).sort();

  const rawEntries: Array<{ dir: string; relPath: string; pkg: NonNullable<ReturnType<typeof readFullPkgJson>> }> = [];
  for (const relPkg of manifestPaths) {
    const compDir = path.dirname(path.join(absRoot, relPkg));
    if (!isInsideReal(absRoot, compDir)) continue;
    const pkg = readFullPkgJson(compDir);
    if (!pkg) continue;
    rawEntries.push({ dir: compDir, relPath: path.relative(absRoot, compDir).replace(/\\/g, '/') || '.', pkg });
  }

  const nameToRel = new Map<string, string>();
  for (const e of rawEntries) {
    if (e.pkg.name) nameToRel.set(e.pkg.name, e.relPath);
  }

  const components: EnterpriseComponentInventory[] = rawEntries.map((e) => {
    const deps = e.pkg.dependencies ?? {};
    const devDeps = e.pkg.devDependencies ?? {};
    const allDeps = { ...deps, ...devDeps };
    const { pm, lockfile } = detectPackageManager(e.dir, absRoot);
    const frameworks = KNOWN_FRAMEWORK_KEYS.filter((k) => Boolean(allDeps[k]));
    const workspaceRelationships = Object.keys(allDeps).filter((d) => nameToRel.has(d));
    const infra: string[] = [];
    if (existsSync(path.join(e.dir, 'Dockerfile')) || existsSync(path.join(absRoot, 'Dockerfile'))) infra.push('docker');
    if (existsSync(path.join(e.dir, 'docker-compose.yml')) || existsSync(path.join(absRoot, 'docker-compose.yml'))) infra.push('docker-compose');
    if (existsSync(path.join(e.dir, 'k8s')) || existsSync(path.join(absRoot, 'k8s'))) infra.push('kubernetes');
    if (existsSync(path.join(absRoot, '.github', 'workflows'))) infra.push('github-actions');
    if (allDeps.kafkajs || allDeps['node-rdkafka']) infra.push('kafka');
    if (allDeps.amqplib) infra.push('rabbitmq');

    const isFrontend = Boolean(allDeps.react || allDeps.vue || allDeps.next) && !allDeps.express && !allDeps.fastify && !allDeps['@nestjs/core'];
    const isRoot = e.relPath === '.' && wsPatterns.length > 0;
    const kind: EnterpriseComponentInventory['kind'] = isRoot
      ? 'monorepo-root'
      : isFrontend
        ? 'frontend'
        : rawEntries.some((other) => other.relPath !== e.relPath && Boolean((other.pkg.dependencies ?? {})[e.pkg.name ?? '']))
          ? 'shared-library'
          : 'service';

    return {
      name: e.pkg.name ?? path.basename(e.dir),
      path: e.dir,
      relPath: e.relPath,
      kind,
      packageManager: pm,
      currentNodeVersion: detectCurrentNodeVersion(e.dir, e.pkg.engines?.node),
      targetNodeVersion: targetMajor,
      frameworks,
      dependencies: deps,
      devDependencies: devDeps,
      scripts: e.pkg.scripts ?? {},
      lockfile,
      workspaceRelationships,
      infrastructureIntegrations: [...new Set(infra)].sort(),
    };
  });

  return {
    schema: 1,
    rootDir: absRoot,
    isMonorepo: wsPatterns.length > 0 || components.length > 1,
    workspacePatterns: wsPatterns,
    components,
  };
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
          if (exec.status === 'failed' || exec.status === 'rolled-back' || exec.status === 'awaiting-authorization') {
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
  const anySucceeded = results.some((r) => r.status === 'succeeded' || r.status === 'previewed');
  const anyAwaiting = results.some((r) => r.status === 'awaiting-authorization');
  const overallStatus = anyFailed ? (anySucceeded ? 'partial-failure' : 'failed') : anyAwaiting ? 'awaiting-authorization' : opts.dryRun !== false ? 'previewed' : 'succeeded';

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
