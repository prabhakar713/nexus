import path from 'node:path';
import { ts } from 'ts-morph';
import { listSourceFiles, readSourceFile } from './files.js';
import { readConfigText } from './config-read.js';

function basePackageName(specifier: string): string | null {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) return null;
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0] ?? null;
}

/** Find declared direct dependencies in package.json `dependencies` never referenced by source files or scripts (`T174`). */
export async function findUnusedDirectDeps(projectDir: string): Promise<string[]> {
  const root = path.resolve(projectDir);
  const pkgRead = readConfigText(path.join(root, 'package.json'));
  if (pkgRead.status !== 'ok') return [];
  let pkg: { dependencies?: Record<string, string>; scripts?: Record<string, string> };
  try {
    pkg = JSON.parse(pkgRead.text.replace(/^\uFEFF/, '')) as typeof pkg;
  } catch {
    return [];
  }
  const declared = Object.keys(pkg.dependencies ?? {});
  if (declared.length === 0) return [];

  const referenced = new Set<string>();
  const scriptBlob = Object.values(pkg.scripts ?? {}).join(' ');
  for (const dep of declared) {
    const short = dep.includes('/') ? dep.split('/').pop()! : dep;
    if (scriptBlob.includes(dep) || (short.length >= 3 && new RegExp(`\\b${short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(scriptBlob))) {
      referenced.add(dep);
    }
  }

  for (const rel of await listSourceFiles(root)) {
    const read = readSourceFile(path.join(root, rel));
    if (read.status !== 'ok') continue;
    const info = ts.preProcessFile(read.text, true, true);
    for (const imp of info.importedFiles) {
      const pkgName = basePackageName(imp.fileName);
      if (pkgName) referenced.add(pkgName);
    }
    // Dynamic import / string require fallback check cleanly
    for (const m of read.text.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const pkgName = basePackageName(m[1]!);
      if (pkgName) referenced.add(pkgName);
    }
  }

  return declared.filter((d) => !referenced.has(d)).sort();
}

/** BFS shortest dependency chains from root direct dependencies to `targetPkg` inside package-lock.json (`deps --why`). */
export function findWhyPaths(projectDir: string, targetPkg: string): string[][] {
  const root = path.resolve(projectDir);
  const lockRead = readConfigText(path.join(root, 'package-lock.json'));
  if (lockRead.status !== 'ok') return [];
  let raw: { packages?: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }> };
  try {
    raw = JSON.parse(lockRead.text) as typeof raw;
  } catch {
    return [];
  }
  const packages = raw.packages ?? {};
  const rootEntry = packages[''] ?? {};
  const direct = [
    ...Object.keys(rootEntry.dependencies ?? {}),
    ...Object.keys(rootEntry.devDependencies ?? {}),
    ...Object.keys(rootEntry.optionalDependencies ?? {}),
  ];

  // Build package -> dependencies adjacency map
  const adj = new Map<string, string[]>();
  for (const [key, entry] of Object.entries(packages)) {
    if (key === '') continue;
    const pkgName = key.split('node_modules/').pop() ?? key;
    const deps = Object.keys(entry?.dependencies ?? {});
    const existing = adj.get(pkgName) ?? [];
    adj.set(pkgName, [...new Set([...existing, ...deps])].sort());
  }

  const paths: string[][] = [];
  const queue: string[][] = direct.sort().map((d) => [d]);
  const visitedDepth = new Map<string, number>();

  while (queue.length > 0 && paths.length < 10) {
    const chain = queue.shift()!;
    const tip = chain[chain.length - 1]!;
    if (tip === targetPkg) {
      paths.push(chain);
      continue;
    }
    const prevDepth = visitedDepth.get(tip);
    if (prevDepth !== undefined && prevDepth < chain.length) continue;
    visitedDepth.set(tip, chain.length);

    if (chain.length >= 6) continue;
    for (const next of adj.get(tip) ?? []) {
      if (!chain.includes(next)) {
        queue.push([...chain, next]);
      }
    }
  }
  return paths;
}
