/**
 * Strict Enterprise Project Configuration Loader (.nexusrc.json / nexus.config.json).
 *
 * Rejects unknown critical keys (`.strict()`) so misconfigured enterprise policies
 * never fail silently.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

export const ProjectConfigSchema = z
  .object({
    schema: z.literal(1).optional(),
    sourceMajor: z.number().int().min(10).max(23).optional(),
    targetMajor: z.number().int().min(12).max(26).default(24),
    strategy: z.enum(['minimal', 'recommended', 'comprehensive', 'security']).default('recommended'),
    bankingProfile: z.boolean().default(false),
    typeAware: z.boolean().default(false),
    include: z.array(z.string()).optional(),
    exclude: z.array(z.string()).optional(),
    pluginAllowlist: z.array(z.string()).optional(),
    qualityGates: z
      .object({
        blockOnCritical: z.boolean().default(true),
        blockOnPeerConflicts: z.boolean().default(true),
      })
      .strict()
      .optional(),
  })
  .strict();

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export interface LoadedProjectConfig {
  file: string | null;
  config: ProjectConfig;
}

const JSON_CONFIG_NAMES = ['.nexusrc.json', 'nexus.config.json', 'node-migration.config.json'];
const ALL_CONFIG_NAMES = [
  '.nexusrc.json',
  'nexus.config.json',
  'nexus.config.mjs',
  'nexus.config.cjs',
  'nexus.config.js',
  'node-migration.config.json',
  'node-migration.config.mjs',
  'node-migration.config.cjs',
  'node-migration.config.js',
];

export function loadProjectConfig(dir: string): LoadedProjectConfig {
  const absDir = path.resolve(dir);
  for (const name of JSON_CONFIG_NAMES) {
    const candidate = path.join(absDir, name);
    if (!existsSync(candidate)) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(candidate, 'utf8')) as unknown;
    } catch (e) {
      throw new Error(`Invalid JSON in configuration file ${candidate}: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      const parsed = ProjectConfigSchema.parse(raw);
      return { file: candidate, config: parsed };
    } catch (e) {
      throw new Error(`Invalid configuration in ${candidate}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return {
    file: null,
    config: ProjectConfigSchema.parse({}),
  };
}

/**
 * Loads project configuration from JSON, MJS, CJS, or JS config files, or an explicit `--config` path.
 */
export async function loadProjectConfigAsync(dir: string, explicitConfigPath?: string): Promise<LoadedProjectConfig> {
  const absDir = path.resolve(dir);
  const candidates = explicitConfigPath
    ? [path.resolve(absDir, explicitConfigPath)]
    : ALL_CONFIG_NAMES.map((n) => path.join(absDir, n));

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    if (candidate.endsWith('.json')) {
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(candidate, 'utf8')) as unknown;
      } catch (e) {
        throw new Error(`Invalid JSON in configuration file ${candidate}: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        return { file: candidate, config: ProjectConfigSchema.parse(raw) };
      } catch (e) {
        throw new Error(`Invalid configuration in ${candidate}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const mod = (await import(pathToFileURL(candidate).href)) as { default?: unknown };
    const raw = mod.default ?? mod;
    try {
      return { file: candidate, config: ProjectConfigSchema.parse(raw) };
    } catch (e) {
      throw new Error(`Invalid configuration in ${candidate}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (explicitConfigPath) {
    throw new Error(`Configuration file not found: ${path.resolve(absDir, explicitConfigPath)}`);
  }
  return { file: null, config: ProjectConfigSchema.parse({}) };
}
