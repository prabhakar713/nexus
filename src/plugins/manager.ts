/**
 * Secure Plugin Architecture & Registry Manager (Prompt 10 Section 6).
 *
 * Security model:
 *   - Validates every plugin manifest against PluginManifestSchema.
 *   - Enforces engine semver compatibility and optional enterprise allowlists.
 *   - Persists metadata in `.nexus/plugins.json` without executing or importing
 *     untrusted plugin entrypoints during registration.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';
import { NEXUS_VERSION } from '../core/version.js';
import type { SdkPluginMetadata } from './sdk.js';
import { evaluateEnterprisePluginPolicy, type EnterprisePluginPolicy, type PluginTrustState } from './trust.js';

export const PluginCategorySchema = z.enum([
  'compat-rule',
  'recipe',
  'framework-adapter',
  'dependency-intel',
  'validator',
  'reporter',
  'policy',
]);

export const PluginManifestSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/),
    name: z.string().min(1),
    version: z.string().refine((v) => semver.valid(v) !== null, 'Must be valid semver'),
    description: z.string().min(1),
    author: z.string().min(1),
    category: PluginCategorySchema,
    supportedEngineRange: z.string().refine((r) => semver.validRange(r) !== null, 'Must be valid semver range'),
    supportedNodeMajors: z.array(z.number().int().positive()).min(1),
    capabilities: z.array(z.string()).default([]),
    permissions: z.array(z.enum(['read-fs', 'write-fs', 'ast-transform', 'report'])).default(['read-fs']),
    entry: z.string().min(1),
  })
  .strict();

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export interface RegisteredPlugin {
  manifest: PluginManifest;
  enabled: boolean;
  registeredAt: string;
}

interface PluginStore {
  schema: 1;
  plugins: RegisteredPlugin[];
}

export class PluginManager {
  private readonly storeFile: string;
  private readonly engineVersion: string;
  private readonly allowlist: Set<string> | null;

  constructor(dir: string, opts: { engineVersion?: string; allowlist?: string[] } = {}) {
    this.storeFile = path.join(path.resolve(dir), '.nexus', 'plugins.json');
    this.engineVersion = opts.engineVersion ?? NEXUS_VERSION;
    this.allowlist = opts.allowlist ? new Set(opts.allowlist) : null;
  }

  private readStore(): PluginStore {
    if (!existsSync(this.storeFile)) return { schema: 1, plugins: [] };
    return JSON.parse(readFileSync(this.storeFile, 'utf8')) as PluginStore;
  }

  private writeStore(store: PluginStore): void {
    mkdirSync(path.dirname(this.storeFile), { recursive: true });
    writeFileSync(this.storeFile, JSON.stringify(store, null, 2) + '\n', 'utf8');
  }

  list(): RegisteredPlugin[] {
    return this.readStore().plugins;
  }

  register(rawManifest: unknown): RegisteredPlugin {
    const manifest = PluginManifestSchema.parse(rawManifest);

    if (this.allowlist && !this.allowlist.has(manifest.id)) {
      throw new Error(`Plugin "${manifest.id}" is blocked by enterprise pluginAllowlist policy.`);
    }
    if (!semver.satisfies(this.engineVersion, manifest.supportedEngineRange)) {
      throw new Error(
        `Plugin "${manifest.id}" requires NEXUS engine ${manifest.supportedEngineRange}, current is ${this.engineVersion}.`,
      );
    }

    const store = this.readStore();
    if (store.plugins.some((p) => p.manifest.id === manifest.id)) {
      throw new Error(`Plugin "${manifest.id}" is already registered.`);
    }

    const entry: RegisteredPlugin = {
      manifest,
      enabled: false, // explicit enable required (never auto-executed)
      registeredAt: new Date().toISOString(),
    };
    store.plugins.push(entry);
    this.writeStore(store);
    return entry;
  }

  enable(id: string, gate?: {
    policy: EnterprisePluginPolicy;
    trustState: PluginTrustState;
    hasValidSignature: boolean;
  }): RegisteredPlugin {
    if (this.allowlist && !this.allowlist.has(id)) {
      throw new Error(`Plugin "${id}" is blocked by enterprise pluginAllowlist policy.`);
    }
    const store = this.readStore();
    const found = store.plugins.find((p) => p.manifest.id === id);
    if (!found) throw new Error(`Plugin "${id}" is not registered.`);
    if (gate) {
      const meta: SdkPluginMetadata = {
        id: found.manifest.id,
        name: found.manifest.name,
        version: found.manifest.version,
        author: found.manifest.author,
        description: found.manifest.description,
        category: 'recipe',
        sdkVersionRange: '^1.0.0',
        nexusCoreVersionRange: found.manifest.supportedEngineRange,
        permissions: [],
        capabilities: found.manifest.capabilities,
        dependencies: {},
      };
      const decision = evaluateEnterprisePluginPolicy(meta, gate.trustState, gate.policy, gate.hasValidSignature);
      if (!decision.allowed) throw new Error(`Refused plugin "${id}": ${decision.reasons.join(' ')}`);
    }
    found.enabled = true;
    this.writeStore(store);
    return found;
  }

  disable(id: string): RegisteredPlugin {
    const store = this.readStore();
    const found = store.plugins.find((p) => p.manifest.id === id);
    if (!found) throw new Error(`Plugin "${id}" is not registered.`);
    found.enabled = false;
    this.writeStore(store);
    return found;
  }

  remove(id: string): boolean {
    const store = this.readStore();
    const before = store.plugins.length;
    store.plugins = store.plugins.filter((p) => p.manifest.id !== id);
    if (store.plugins.length === before) return false;
    this.writeStore(store);
    return true;
  }
}

export {
  PluginExtensionHost,
  type DependencyRuleExtension,
  type ValidationHookExtension,
  type OrgPolicyExtension,
} from './extension-host.js';

export {
  NEXUS_PLUGIN_SDK_VERSION,
  SdkPluginCategorySchema,
  SdkPluginPermissionSchema,
  SdkPluginMetadataSchema,
  checkSdkCompatibility,
  defineNexusPlugin,
  type SdkPluginCategory,
  type SdkPluginPermission,
  type SdkPluginMetadata,
  type ReporterExtension,
  type AnalyzerExtension,
  type NexusPluginContext,
  type NexusPluginDefinition,
} from './sdk.js';

export {
  runPluginModuleIsolated,
  type SandboxExecutionOptions,
  type SandboxExecutionResult,
} from './sandbox-runner.js';

export {
  resolvePluginDependencies,
  type ResolvablePluginNode,
  type PluginResolutionConflict,
  type PluginResolutionResult,
} from './resolver.js';

export {
  signPluginPayload,
  verifyPluginSignature,
  computePluginSha256,
  evaluateEnterprisePluginPolicy,
  certifyPlugin,
  type PluginTrustState,
  type PluginCertificationLevel,
  type PluginTrustRecord,
  type EnterprisePluginPolicy,
} from './trust.js';

export {
  LocalPluginRegistry,
  type RegistryPluginEntry,
} from './registry.js';

export {
  nodeLegacyCleanupPlugin,
  utilLogRecipe,
} from './packs/node-legacy-cleanup-plugin.js';
