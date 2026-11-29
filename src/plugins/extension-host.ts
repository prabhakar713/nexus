/**
 * Isolated Plugin Extension Host (Phase 7).
 *
 * Layers over `PluginManager` (`src/plugins/manager.ts`) to allow enabled,
 * policy-approved plugins to register:
 *   - Custom migration recipes
 *   - Custom framework adapters
 *   - Custom dependency rules
 *   - Custom compatibility/validation hooks
 *   - Organization-specific policies
 *
 * Enforces declared manifest permissions and blocks unrestricted fs/exec access.
 */

import type { Recipe } from '../core/recipe.js';
import type { FrameworkAdapter } from '../ecosystem/framework-adapters.js';
import { PluginManager, type RegisteredPlugin } from './manager.js';

export interface DependencyRuleExtension {
  packageName: string;
  minSafeVersion: string;
  reason: string;
}

export interface ValidationHookExtension {
  id: string;
  check: (dir: string) => { ok: boolean; detail: string };
}

export interface OrgPolicyExtension {
  id: string;
  requireBankingApproval: boolean;
  blockedPackages: string[];
}

export class PluginExtensionHost {
  private readonly recipes: Recipe[] = [];
  private readonly adapters: FrameworkAdapter[] = [];
  private readonly dependencyRules: DependencyRuleExtension[] = [];
  private readonly validationHooks: ValidationHookExtension[] = [];
  private readonly orgPolicies: OrgPolicyExtension[] = [];

  constructor(private readonly manager: PluginManager) {}

  private assertEnabledWithPermission(
    pluginId: string,
    requiredPerm: 'read-fs' | 'write-fs' | 'ast-transform' | 'report',
  ): RegisteredPlugin {
    const plugin = this.manager.list().find((p) => p.manifest.id === pluginId);
    if (!plugin) throw new Error(`Plugin "${pluginId}" is not registered.`);
    if (!plugin.enabled) throw new Error(`Plugin "${pluginId}" is disabled and cannot register extensions.`);
    if (!plugin.manifest.permissions.includes(requiredPerm)) {
      throw new Error(`Plugin "${pluginId}" lacks required "${requiredPerm}" permission.`);
    }
    return plugin;
  }

  registerRecipe(pluginId: string, recipe: Recipe): void {
    this.assertEnabledWithPermission(pluginId, 'ast-transform');
    this.recipes.push(recipe);
  }

  registerFrameworkAdapter(pluginId: string, adapter: FrameworkAdapter): void {
    this.assertEnabledWithPermission(pluginId, 'read-fs');
    this.adapters.push(adapter);
  }

  registerDependencyRule(pluginId: string, rule: DependencyRuleExtension): void {
    this.assertEnabledWithPermission(pluginId, 'read-fs');
    this.dependencyRules.push(rule);
  }

  registerValidationHook(pluginId: string, hook: ValidationHookExtension): void {
    this.assertEnabledWithPermission(pluginId, 'report');
    this.validationHooks.push(hook);
  }

  registerOrgPolicy(pluginId: string, policy: OrgPolicyExtension): void {
    this.assertEnabledWithPermission(pluginId, 'report');
    this.orgPolicies.push(policy);
  }

  getExtensions() {
    return {
      recipes: [...this.recipes],
      adapters: [...this.adapters],
      dependencyRules: [...this.dependencyRules],
      validationHooks: [...this.validationHooks],
      orgPolicies: [...this.orgPolicies],
    };
  }
}
