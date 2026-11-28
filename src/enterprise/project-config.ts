/**
 * Strict Enterprise Project Configuration Loader (.nexusrc.json / nexus.config.json).
 *
 * Rejects unknown critical keys (`.strict()`) so misconfigured enterprise policies
 * never fail silently.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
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

export function loadProjectConfig(dir: string): LoadedProjectConfig {
  const absDir = path.resolve(dir);
  for (const name of ['.nexusrc.json', 'nexus.config.json']) {
    const candidate = path.join(absDir, name);
    if (!existsSync(candidate)) continue;
    const raw = JSON.parse(readFileSync(candidate, 'utf8')) as unknown;
    const parsed = ProjectConfigSchema.parse(raw);
    return { file: candidate, config: parsed };
  }
  return {
    file: null,
    config: ProjectConfigSchema.parse({}),
  };
}
