/**
 * Universal Project Discovery Engine (Phase 3).
 *
 * Discovers single-package apps, monorepos, multi-service repos, workspaces
 * (npm, Yarn Classic/Berry, pnpm, Corepack), module systems (esm, commonjs, mixed),
 * TypeScript/JavaScript usage, and multi-source framework/package evidence.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { listSourceFiles } from '../core/files.js';
import { readLockfile } from '../core/lockfile.js';
import { analyseWorkspaces, type WorkspaceReport } from '../core/workspaces.js';
import { detectFrameworksAndTooling, type FrameworksReport } from '../deps/frameworks.js';
import { discoverEnterpriseServices, type DiscoveredService } from '../enterprise/multi-service.js';

export type ProjectTopology = 'single-package' | 'monorepo' | 'multi-service';
export type ModuleSystemKind = 'esm' | 'commonjs' | 'mixed' | 'unknown';
export type PackageManagerKind = 'npm' | 'yarn-classic' | 'yarn-berry' | 'pnpm' | 'unknown';

export interface UniversalProjectProfile {
  schema: 1;
  dir: string;
  topology: ProjectTopology;
  packageManager: PackageManagerKind;
  corepackPin: string | null;
  moduleSystem: ModuleSystemKind;
  hasTypeScript: boolean;
  hasJavaScript: boolean;
  workspaces: WorkspaceReport;
  services: DiscoveredService[];
  frameworks: FrameworksReport;
  hasOverridesOrResolutions: boolean;
  sourceFileCount: number;
}

export async function discoverUniversalProject(dir: string): Promise<UniversalProjectProfile> {
  const absDir = path.resolve(dir);
  const pkgPath = path.join(absDir, 'package.json');
  let pkgJson: Record<string, unknown> = {};
  if (existsSync(pkgPath)) {
    try {
      pkgJson = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    } catch {
      pkgJson = {};
    }
  }

  const corepackPin = typeof pkgJson.packageManager === 'string' ? pkgJson.packageManager : null;
  let packageManager: PackageManagerKind = 'unknown';
  try {
    const lock = readLockfile(absDir);
    if (lock.lockfileName === 'package-lock.json' || lock.lockfileName === 'npm-shrinkwrap.json') packageManager = 'npm';
    else if (lock.lockfileName === 'pnpm-lock.yaml') packageManager = 'pnpm';
    else if (lock.lockfileName === 'yarn.lock') {
      const yarnRaw = readFileSync(path.join(absDir, 'yarn.lock'), 'utf8');
      packageManager = yarnRaw.includes('__metadata:') ? 'yarn-berry' : 'yarn-classic';
    }
  } catch {
    if (corepackPin?.startsWith('pnpm@')) packageManager = 'pnpm';
    else if (corepackPin?.startsWith('yarn@')) packageManager = corepackPin.startsWith('yarn@1.') ? 'yarn-classic' : 'yarn-berry';
    else if (corepackPin?.startsWith('npm@')) packageManager = 'npm';
  }

  const workspaces = await analyseWorkspaces(absDir);
  const { services } = discoverEnterpriseServices(absDir);
  const topology: ProjectTopology =
    workspaces.memberCount > 0 ? 'monorepo'
    : services.length > 1 ? 'multi-service'
    : 'single-package';

  const files = await listSourceFiles(absDir);
  const hasTypeScript = existsSync(path.join(absDir, 'tsconfig.json')) || files.some((f) => /\.(?:ts|tsx|cts|mts)$/.test(f));
  const hasJavaScript = files.some((f) => /\.(?:js|jsx|cjs|mjs)$/.test(f));

  const hasMjs = files.some((f) => /\.(?:mjs|mts)$/.test(f)) || pkgJson.type === 'module';
  const hasCjs = files.some((f) => /\.(?:cjs|cts)$/.test(f)) || pkgJson.type === 'commonjs';
  const moduleSystem: ModuleSystemKind =
    hasMjs && hasCjs ? 'mixed'
    : hasMjs ? 'esm'
    : hasCjs || files.length > 0 ? 'commonjs'
    : 'unknown';

  const hasOverridesOrResolutions = Boolean(pkgJson.overrides || pkgJson.resolutions);
  const frameworks = await detectFrameworksAndTooling(absDir);

  return {
    schema: 1,
    dir: absDir,
    topology,
    packageManager,
    corepackPin,
    moduleSystem,
    hasTypeScript,
    hasJavaScript,
    workspaces,
    services,
    frameworks,
    hasOverridesOrResolutions,
    sourceFileCount: files.length,
  };
}
