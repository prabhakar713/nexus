/**
 * Dependency Graph & Conflict Resolver (Prompt 5 Sections 2 & 3).
 *
 * Combines package.json manifest declarations with readLockfile() lockfile entries
 * to construct a directed dependency graph, detect duplicate versions, peer conflicts,
 * missing lockfile entries, cyclic dependencies, and non-registry specifiers.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import semver from 'semver';
import { readLockfile, type LockRead } from '../core/lockfile.js';
import { readWorkspacePatterns } from '../core/workspaces.js';

export type DependencyType = 'prod' | 'dev' | 'peer' | 'optional' | 'bundled' | 'transitive';

export interface DependencyNode {
  name: string;
  declaredRange: string | null;
  installedVersions: string[];
  dependencyType: DependencyType;
  enginesNode: string | null;
  hasInstallScript: boolean;
  optional: boolean;
  peer: boolean;
  os: string[];
  cpu: string[];
  parents: string[];
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  exportsSubpaths?: string[];
  deprecated?: boolean;
}

export interface PeerConflict {
  consumer: string;
  peer: string;
  requiredRange: string;
  installedVersion: string | null;
  reason: 'missing' | 'incompatible';
}

export interface DependencyGraphReport {
  schema: 1;
  dir: string;
  lockfileVersion: number | null;
  packageManager: string;
  partial: boolean;
  workspaces: string[];
  overrides: Record<string, unknown>;
  nodes: Record<string, DependencyNode>;
  edges: Array<{ from: string; to: string; range: string }>;
  duplicates: Array<{ name: string; versions: string[] }>;
  peerConflicts: PeerConflict[];
  cycles: string[][];
  missingFromLockfile: Array<{ name: string; declaredRange: string; type: DependencyType }>;
  nonRegistrySpecifiers: Array<{ name: string; range: string; kind: 'git' | 'file' | 'url' }>;
}

function classifyNonRegistry(range: string): 'git' | 'file' | 'url' | null {
  if (/^(git\+|git:\/\/|github:|gitlab:|bitbucket:)/i.test(range)) return 'git';
  if (/^(file:|link:|workspace:)/i.test(range)) return 'file';
  if (/^https?:\/\//i.test(range)) return 'url';
  return null;
}

function readRawJson(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function buildDependencyGraph(dir: string): DependencyGraphReport {
  const absDir = path.resolve(dir);
  const pkgJson = readRawJson(path.join(absDir, 'package.json')) ?? {};

  let lock: LockRead | null = null;
  try {
    lock = readLockfile(absDir);
  } catch {
    lock = null;
  }

  const rawLock = lock?.lockfileName === 'package-lock.json' ? readRawJson(path.join(absDir, 'package-lock.json')) : null;
  const rawPackages = (rawLock?.packages as Record<string, Record<string, unknown>> | undefined) ?? {};
  const rawV1Deps = (rawLock?.dependencies as Record<string, Record<string, unknown>> | undefined) ?? {};

  const nodes: Record<string, DependencyNode> = {};
  const edges: Array<{ from: string; to: string; range: string }> = [];
  const missingFromLockfile: DependencyGraphReport['missingFromLockfile'] = [];
  const nonRegistrySpecifiers: DependencyGraphReport['nonRegistrySpecifiers'] = [];

  const ensureNode = (name: string, type: DependencyType = 'transitive'): DependencyNode => {
    if (!nodes[name]) {
      nodes[name] = {
        name,
        declaredRange: null,
        installedVersions: [],
        dependencyType: type,
        enginesNode: null,
        hasInstallScript: false,
        optional: false,
        peer: false,
        os: [],
        cpu: [],
        parents: [],
        dependencies: {},
        peerDependencies: {},
      };
    }
    return nodes[name]!;
  };

  // 1. Seed from package.json manifest
  const manifestBuckets: Array<[string, DependencyType]> = [
    ['dependencies', 'prod'],
    ['devDependencies', 'dev'],
    ['peerDependencies', 'peer'],
    ['optionalDependencies', 'optional'],
  ];
  const bundled = new Set<string>(
    Array.isArray(pkgJson.bundledDependencies)
      ? (pkgJson.bundledDependencies as string[])
      : Array.isArray(pkgJson.bundleDependencies)
        ? (pkgJson.bundleDependencies as string[])
        : [],
  );

  for (const [field, depType] of manifestBuckets) {
    const map = (pkgJson[field] as Record<string, string> | undefined) ?? {};
    for (const [name, range] of Object.entries(map)) {
      const node = ensureNode(name, bundled.has(name) ? 'bundled' : depType);
      node.declaredRange = range;
      node.dependencyType = bundled.has(name) ? 'bundled' : depType;
      if (depType === 'optional') node.optional = true;
      if (depType === 'peer') node.peer = true;
      edges.push({ from: '<root>', to: name, range });
      if (!node.parents.includes('<root>')) node.parents.push('<root>');

      const specKind = classifyNonRegistry(range);
      if (specKind) nonRegistrySpecifiers.push({ name, range, kind: specKind });
    }
  }

  // 1b. Aggregate monorepo workspace member manifests (if present)
  const wsPatterns = readWorkspacePatterns(absDir).patterns;
  if (wsPatterns.length > 0) {
    const memberPkgPaths = fg.sync(
      wsPatterns.map((p) => `${p.replace(/\/+$/, '')}/package.json`),
      { cwd: absDir, ignore: ['**/node_modules/**', '**/.git/**'], onlyFiles: true, followSymbolicLinks: false },
    );
    for (const relPkg of memberPkgPaths) {
      const mPkg = readRawJson(path.join(absDir, relPkg));
      if (!mPkg) continue;
      const memberName = typeof mPkg.name === 'string' && mPkg.name ? mPkg.name : path.dirname(relPkg);
      for (const [field, depType] of manifestBuckets) {
        const map = (mPkg[field] as Record<string, string> | undefined) ?? {};
        for (const [name, range] of Object.entries(map)) {
          const node = ensureNode(name, depType);
          if (!node.declaredRange) node.declaredRange = range;
          edges.push({ from: memberName, to: name, range });
          if (!node.parents.includes(memberName)) node.parents.push(memberName);
        }
      }
    }
  }

  // 2. Populate installed versions and transitive metadata from readLockfile()
  if (lock) {
    for (const pkg of lock.packages) {
      if (!pkg.installed) continue;
      const node = ensureNode(pkg.name, 'transitive');
      if (pkg.version && !node.installedVersions.includes(pkg.version)) {
        node.installedVersions.push(pkg.version);
      }
      if (pkg.enginesNode && !node.enginesNode) node.enginesNode = pkg.enginesNode;
      if (pkg.hasInstallScript) node.hasInstallScript = true;
      if (pkg.optional) node.optional = true;
      if (pkg.peer) node.peer = true;

      const rawMeta = rawPackages[pkg.key] ?? rawV1Deps[pkg.name];
      if (Array.isArray(rawMeta?.os)) node.os = rawMeta.os.map(String);
      else if (Array.isArray(pkg.os)) node.os = pkg.os;
      if (Array.isArray(rawMeta?.cpu)) node.cpu = rawMeta.cpu.map(String);
      else if (Array.isArray(pkg.cpu)) node.cpu = pkg.cpu;

      const subDeps = (rawMeta?.dependencies as Record<string, string> | undefined) ?? pkg.dependencies ?? {};
      for (const [depName, depRange] of Object.entries(subDeps)) {
        node.dependencies[depName] = depRange;
        edges.push({ from: pkg.name, to: depName, range: depRange });
        const targetNode = ensureNode(depName, 'transitive');
        if (!targetNode.parents.includes(pkg.name)) targetNode.parents.push(pkg.name);
      }
      const subPeers = (rawMeta?.peerDependencies as Record<string, string> | undefined) ?? pkg.peerDependencies ?? {};
      for (const [peerName, peerRange] of Object.entries(subPeers)) {
        node.peerDependencies[peerName] = peerRange;
      }
    }
  }

  // Also parse v1 nested `requires` if present
  for (const [pkgName, entry] of Object.entries(rawV1Deps)) {
    const node = ensureNode(pkgName, 'transitive');
    const reqs = (entry.requires as Record<string, string> | undefined) ?? {};
    for (const [depName, depRange] of Object.entries(reqs)) {
      node.dependencies[depName] = depRange;
      edges.push({ from: pkgName, to: depName, range: depRange });
      const targetNode = ensureNode(depName, 'transitive');
      if (!targetNode.parents.includes(pkgName)) targetNode.parents.push(pkgName);
    }
  }

  // 3. Detect missing direct dependencies from lockfile
  if (lock) {
    for (const node of Object.values(nodes)) {
      if (node.declaredRange && node.dependencyType !== 'peer' && node.installedVersions.length === 0) {
        missingFromLockfile.push({
          name: node.name,
          declaredRange: node.declaredRange,
          type: node.dependencyType,
        });
      }
    }
  }

  // 4. Detect duplicate versions
  const duplicates = Object.values(nodes)
    .filter((n) => n.installedVersions.length > 1)
    .map((n) => ({ name: n.name, versions: [...n.installedVersions].sort() }));

  // 5. Detect peer dependency conflicts (multi-version aware)
  const peerConflicts: PeerConflict[] = [];
  for (const node of Object.values(nodes)) {
    for (const [peerName, reqRange] of Object.entries(node.peerDependencies)) {
      const peerNode = nodes[peerName];
      const versions = peerNode?.installedVersions ?? [];
      if (versions.length === 0) {
        peerConflicts.push({ consumer: node.name, peer: peerName, requiredRange: reqRange, installedVersion: null, reason: 'missing' });
      } else if (semver.validRange(reqRange)) {
        const incompatible = versions.find((v) => semver.valid(v) && !semver.satisfies(v, reqRange));
        const anySatisfies = versions.some((v) => semver.valid(v) && semver.satisfies(v, reqRange));
        if (!anySatisfies || (versions.length > 1 && incompatible)) {
          peerConflicts.push({
            consumer: node.name,
            peer: peerName,
            requiredRange: reqRange,
            installedVersion: incompatible ?? versions[0]!,
            reason: 'incompatible',
          });
        }
      }
    }
  }

  // 6. Detect cycles using true iterative DFS
  const cycles: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const pathStack: string[] = [];

  for (const startName of Object.keys(nodes)) {
    if ((state.get(startName) ?? 0) !== 0) continue;
    const frames: Array<{ name: string; deps: string[]; idx: number }> = [
      { name: startName, deps: Object.keys(nodes[startName]?.dependencies ?? {}), idx: 0 },
    ];
    state.set(startName, 1);
    pathStack.push(startName);

    while (frames.length > 0) {
      const top = frames[frames.length - 1]!;
      if (top.idx < top.deps.length) {
        const next = top.deps[top.idx++]!;
        const st = state.get(next) ?? 0;
        if (st === 1) {
          const cycleIdx = pathStack.indexOf(next);
          if (cycleIdx >= 0) cycles.push([...pathStack.slice(cycleIdx), next]);
        } else if (st === 0 && nodes[next]) {
          state.set(next, 1);
          pathStack.push(next);
          frames.push({ name: next, deps: Object.keys(nodes[next]!.dependencies), idx: 0 });
        }
      } else {
        frames.pop();
        pathStack.pop();
        state.set(top.name, 2);
      }
    }
  }

  // 7. Inspect installed package.json `exports` and lockfile deprecation markers (non-fatal)
  for (const [pkgName, node] of Object.entries(nodes)) {
    const rawPkgEntry = rawPackages[`node_modules/${pkgName}`];
    if (rawPkgEntry?.deprecated) node.deprecated = true;
    const nmPkgPath = path.join(absDir, 'node_modules', pkgName, 'package.json');
    if (existsSync(nmPkgPath)) {
      const nmPkg = readRawJson(nmPkgPath);
      if (nmPkg?.deprecated) node.deprecated = true;
      if (nmPkg?.exports && typeof nmPkg.exports === 'object' && !Array.isArray(nmPkg.exports)) {
        node.exportsSubpaths = Object.keys(nmPkg.exports as Record<string, unknown>);
      } else if (typeof nmPkg?.exports === 'string') {
        node.exportsSubpaths = ['.'];
      }
    }
  }

  const workspaces = wsPatterns;
  const pnpmCfg = pkgJson.pnpm as { overrides?: Record<string, unknown> } | undefined;
  const mergedOverrides: Record<string, unknown> = {
    ...((pkgJson.resolutions as Record<string, unknown> | undefined) ?? {}),
    ...(pnpmCfg?.overrides ?? {}),
    ...((pkgJson.overrides as Record<string, unknown> | undefined) ?? {}),
  };

  return {
    schema: 1,
    dir: absDir,
    lockfileVersion: lock?.lockfileVersion ?? null,
    packageManager: lock?.packageManager ?? 'npm',
    partial: lock?.partial ?? true,
    workspaces,
    overrides: mergedOverrides,
    nodes,
    edges,
    duplicates,
    peerConflicts,
    cycles,
    missingFromLockfile,
    nonRegistrySpecifiers,
  };
}

/** Transitive impact analysis: returns all direct and indirect dependents of `pkgName`. */
export function impactOf(graph: DependencyGraphReport, pkgName: string): string[] {
  const impacted = new Set<string>();
  const queue = [pkgName];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const node = graph.nodes[cur];
    if (!node) continue;
    for (const parent of node.parents) {
      if (parent === '<root>' || impacted.has(parent)) continue;
      impacted.add(parent);
      queue.push(parent);
    }
  }
  return [...impacted].sort();
}
