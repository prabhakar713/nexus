/**
 * Deterministic Plugin Dependency & Conflict Resolver (Phase 11 Stage D).
 */

import semver from 'semver';
import { NEXUS_VERSION } from '../core/version.js';
import { checkSdkCompatibility, type SdkPluginMetadata } from './sdk.js';

export interface ResolvablePluginNode {
  meta: SdkPluginMetadata;
  providedRecipeIds?: string[];
}

export interface PluginResolutionConflict {
  pluginId: string;
  kind: 'core-incompatible' | 'sdk-incompatible' | 'missing-dependency' | 'version-mismatch' | 'circular-dependency' | 'recipe-collision';
  detail: string;
}

export interface PluginResolutionResult {
  ok: boolean;
  loadOrder: string[];
  conflicts: PluginResolutionConflict[];
}

export function resolvePluginDependencies(
  plugins: ResolvablePluginNode[],
  opts: { currentCoreVersion?: string } = {},
): PluginResolutionResult {
  const coreVer = opts.currentCoreVersion ?? NEXUS_VERSION;
  const byId = new Map(plugins.map((p) => [p.meta.id, p]));
  const conflicts: PluginResolutionConflict[] = [];

  // 1. Version & compatibility checks
  const recipeOwners = new Map<string, string>();
  for (const node of plugins) {
    const { id, sdkVersionRange, nexusCoreVersionRange, dependencies } = node.meta;
    const sdkCheck = checkSdkCompatibility(sdkVersionRange);
    if (!sdkCheck.compatible) {
      conflicts.push({ pluginId: id, kind: 'sdk-incompatible', detail: sdkCheck.reason ?? 'SDK incompatible' });
    }
    if (!semver.satisfies(coreVer, nexusCoreVersionRange)) {
      conflicts.push({
        pluginId: id,
        kind: 'core-incompatible',
        detail: `Plugin "${id}" requires NEXUS core "${nexusCoreVersionRange}", current core is "${coreVer}".`,
      });
    }
    for (const [depId, depRange] of Object.entries(dependencies)) {
      const target = byId.get(depId);
      if (!target) {
        conflicts.push({ pluginId: id, kind: 'missing-dependency', detail: `Missing required dependency "${depId}@${depRange}".` });
      } else if (!semver.satisfies(target.meta.version, depRange)) {
        conflicts.push({
          pluginId: id,
          kind: 'version-mismatch',
          detail: `Plugin "${id}" requires "${depId}@${depRange}", found "${target.meta.version}".`,
        });
      }
    }
    for (const rId of node.providedRecipeIds ?? []) {
      const prev = recipeOwners.get(rId);
      if (prev && prev !== id) {
        conflicts.push({
          pluginId: id,
          kind: 'recipe-collision',
          detail: `Recipe ID "${rId}" collides with already registered plugin "${prev}".`,
        });
      } else {
        recipeOwners.set(rId, id);
      }
    }
  }

  // 2. Deterministic topological sort (detecting cycles)
  const visited = new Map<string, 'visiting' | 'done'>();
  const loadOrder: string[] = [];

  const visit = (id: string, stack: string[]) => {
    const state = visited.get(id);
    if (state === 'done') return;
    if (state === 'visiting') {
      conflicts.push({
        pluginId: id,
        kind: 'circular-dependency',
        detail: `Circular plugin dependency detected: ${[...stack, id].join(' -> ')}`,
      });
      return;
    }
    visited.set(id, 'visiting');
    const node = byId.get(id);
    if (node) {
      for (const depId of Object.keys(node.meta.dependencies).sort()) {
        if (byId.has(depId)) visit(depId, [...stack, id]);
      }
    }
    visited.set(id, 'done');
    loadOrder.push(id);
  };

  for (const id of [...byId.keys()].sort()) {
    visit(id, []);
  }

  return {
    ok: conflicts.length === 0,
    loadOrder,
    conflicts,
  };
}
