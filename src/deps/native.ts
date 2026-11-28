/**
 * Native Module ABI vs N-API Classifier (Prompt 5 Section 9).
 *
 * Distinguishes N-API addons (ABI-stable across Node.js majors) from V8/NAN/node-gyp
 * modules whose compiled .node binary breaks on every Node.js ABI bump.
 */

import type { DependencyGraphReport } from './graph.js';

export type NativeAbiKind = 'napi' | 'v8-abi' | 'platform-binary';

export interface NativeModuleEntry {
  name: string;
  version: string | null;
  abiKind: NativeAbiKind;
  hasInstallScript: boolean;
  os: string[];
  cpu: string[];
  action: string;
}

export interface NativeModuleReport {
  schema: 1;
  toMajor: number;
  modules: NativeModuleEntry[];
  requiresRebuildCount: number;
}

const KNOWN_NAPI_PACKAGES = new Set(['bcrypt', 'sharp', 'sqlite3', 'better-sqlite3', 'canvas']);
const KNOWN_PLATFORM_BINARY_PACKAGES = new Set(['esbuild', 'swc', '@swc/core', 'lightningcss', '@parcel/watcher']);

export function classifyNativeModules(graph: DependencyGraphReport, toMajor: number): NativeModuleReport {
  const modules: NativeModuleEntry[] = [];

  for (const node of Object.values(graph.nodes)) {
    const depNames = Object.keys(node.dependencies);
    const usesNodeAddonApi = depNames.includes('node-addon-api');
    const usesNan = depNames.includes('nan') || depNames.includes('node-gyp') || depNames.includes('bindings');
    const hasPlatformRestriction = node.os.length > 0 || node.cpu.length > 0;
    const isKnownNative =
      KNOWN_NAPI_PACKAGES.has(node.name) ||
      KNOWN_PLATFORM_BINARY_PACKAGES.has(node.name) ||
      node.hasInstallScript ||
      usesNodeAddonApi ||
      usesNan;

    if (!isKnownNative) continue;

    let abiKind: NativeAbiKind = 'v8-abi';
    if (KNOWN_PLATFORM_BINARY_PACKAGES.has(node.name) || hasPlatformRestriction) {
      abiKind = 'platform-binary';
    } else if (usesNodeAddonApi || KNOWN_NAPI_PACKAGES.has(node.name)) {
      abiKind = 'napi';
    }

    const action =
      abiKind === 'napi'
        ? `N-API module: ABI-stable across Node majors, but verify prebuilt binaries or rebuild for Node ${toMajor} on target OS/CPU.`
        : abiKind === 'platform-binary'
          ? `Platform-specific binary: verify OS (${node.os.join(',') || 'any'}) / CPU (${node.cpu.join(',') || 'any'}) prebuild availability for Node ${toMajor}.`
          : `V8/NAN native addon: requires recompilation (node-gyp / C++ toolchain) or package upgrade for Node ${toMajor} ABI.`;

    modules.push({
      name: node.name,
      version: node.installedVersions[0] ?? null,
      abiKind,
      hasInstallScript: node.hasInstallScript,
      os: node.os,
      cpu: node.cpu,
      action,
    });
  }

  modules.sort((a, b) => a.name.localeCompare(b.name));
  return {
    schema: 1,
    toMajor,
    modules,
    requiresRebuildCount: modules.filter((m) => m.abiKind === 'v8-abi').length,
  };
}
