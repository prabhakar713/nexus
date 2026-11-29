/**
 * Official NEXUS Plugin SDK (Phase 11).
 *
 * Provides strongly typed contracts, Zod runtime validation, lifecycle hooks,
 * SDK semver compatibility checking, and optional registration points across
 * all 10 plugin categories without requiring unused interfaces.
 */

import semver from 'semver';
import { z } from 'zod';
import type { Recipe } from '../core/recipe.js';
import type { FrameworkAdapter } from '../ecosystem/framework-adapters.js';
import type { DependencyRuleExtension, OrgPolicyExtension, ValidationHookExtension } from './extension-host.js';

export const NEXUS_PLUGIN_SDK_VERSION = '1.0.0';

export const SdkPluginCategorySchema = z.enum([
  'recipe',
  'ast',
  'framework',
  'dependency',
  'validator',
  'policy',
  'reporter',
  'integration',
  'analyzer',
  'provider',
]);
export type SdkPluginCategory = z.infer<typeof SdkPluginCategorySchema>;

export const SdkPluginPermissionSchema = z.enum([
  'read-fs',
  'write-fs',
  'ast-transform',
  'network',
  'report',
]);
export type SdkPluginPermission = z.infer<typeof SdkPluginPermissionSchema>;

export const SdkPluginMetadataSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,64}$/),
  name: z.string().min(2),
  version: z.string().refine((v) => semver.valid(v) !== null, 'Must be valid semver'),
  author: z.string().min(2),
  description: z.string().min(4),
  category: SdkPluginCategorySchema,
  sdkVersionRange: z.string().default('^1.0.0'),
  nexusCoreVersionRange: z.string().default('^1.0.0'),
  permissions: z.array(SdkPluginPermissionSchema).default([]),
  capabilities: z.array(z.string()).default([]),
  dependencies: z.record(z.string(), z.string()).default({}),
});

export type SdkPluginMetadata = z.infer<typeof SdkPluginMetadataSchema>;

export interface ReporterExtension {
  id: string;
  format: string;
  render: (payload: unknown) => string;
}

export interface AnalyzerExtension {
  id: string;
  analyze: (dir: string) => { findings: Array<{ file: string; message: string; severity: 'info' | 'warn' | 'error' }> };
}

export interface NexusPluginContext {
  readonly pluginId: string;
  readonly sdkVersion: string;
  readonly config: Record<string, unknown>;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
  registerRecipe: (recipe: Recipe) => void;
  registerFrameworkAdapter: (adapter: FrameworkAdapter) => void;
  registerDependencyRule: (rule: DependencyRuleExtension) => void;
  registerValidationHook: (hook: ValidationHookExtension) => void;
  registerOrgPolicy: (policy: OrgPolicyExtension) => void;
  registerReporter: (reporter: ReporterExtension) => void;
  registerAnalyzer: (analyzer: AnalyzerExtension) => void;
}

export interface NexusPluginDefinition {
  meta: SdkPluginMetadata;
  configSchema?: z.ZodType<Record<string, unknown>>;
  init?: (ctx: NexusPluginContext) => Promise<void> | void;
  register: (ctx: NexusPluginContext) => Promise<void> | void;
  cleanup?: () => Promise<void> | void;
}

export function checkSdkCompatibility(sdkVersionRange: string, currentSdk = NEXUS_PLUGIN_SDK_VERSION): {
  compatible: boolean;
  reason?: string;
} {
  if (!semver.validRange(sdkVersionRange)) {
    return { compatible: false, reason: `Invalid SDK version range "${sdkVersionRange}".` };
  }
  if (!semver.satisfies(currentSdk, sdkVersionRange)) {
    return {
      compatible: false,
      reason: `Plugin requires NEXUS Plugin SDK "${sdkVersionRange}", current SDK is "${currentSdk}".`,
    };
  }
  return { compatible: true };
}

export function defineNexusPlugin(def: {
  meta: z.input<typeof SdkPluginMetadataSchema>;
  configSchema?: z.ZodType<Record<string, unknown>>;
  init?: NexusPluginDefinition['init'];
  register: NexusPluginDefinition['register'];
  cleanup?: NexusPluginDefinition['cleanup'];
}): NexusPluginDefinition {
  const parsedMeta = SdkPluginMetadataSchema.parse(def.meta);
  const compat = checkSdkCompatibility(parsedMeta.sdkVersionRange);
  if (!compat.compatible) {
    throw new Error(compat.reason);
  }
  if (typeof def.register !== 'function') {
    throw new Error(`Plugin "${parsedMeta.id}" must provide a register(ctx) function.`);
  }
  return {
    meta: parsedMeta,
    configSchema: def.configSchema,
    init: def.init,
    register: def.register,
    cleanup: def.cleanup,
  };
}
