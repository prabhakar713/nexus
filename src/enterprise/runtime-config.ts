/**
 * Standardized Runtime Configuration & Startup Validation (Phase 8).
 *
 * Separates development, staging, and production settings, validates all
 * constraints via Zod, and fails fast on missing/conflicting security config
 * (never hardcoding credentials).
 */

import { z } from 'zod';

export type NexusRuntimeEnv = 'development' | 'test' | 'staging' | 'production';
export type NexusLogLevel = 'debug' | 'info' | 'warn' | 'error';

export const RuntimeConfigSchema = z
  .object({
    env: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    host: z.string().min(1).default('127.0.0.1'),
    port: z.number().int().min(0).max(65535).default(4310),
    authSecret: z.string().min(16).optional(),
    logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    maxConcurrency: z.number().int().min(1).max(128).default(4),
    rateLimitPerMin: z.number().int().min(1).max(100_000).default(120),
    maxFileBytes: z.number().int().min(1024).max(100 * 1024 * 1024).default(5 * 1024 * 1024),
    stateDir: z.string().min(1).default('.nexus-state'),
  })
  .superRefine((cfg, ctx) => {
    const isLoopback = cfg.host === '127.0.0.1' || cfg.host === 'localhost' || cfg.host === '::1';
    if (cfg.env === 'production' && !isLoopback && !cfg.authSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['authSecret'],
        message: 'NEXUS_AUTH_SECRET (>=16 chars) is required in production when binding non-loopback interfaces.',
      });
    }
  });

export type NexusRuntimeConfig = z.infer<typeof RuntimeConfigSchema>;

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): NexusRuntimeConfig {
  const raw = {
    env: (env.NEXUS_ENV ?? env.NODE_ENV ?? 'development') as NexusRuntimeEnv,
    host: env.NEXUS_HOST ?? '127.0.0.1',
    port: env.NEXUS_PORT !== undefined ? Number(env.NEXUS_PORT) : 4310,
    ...(env.NEXUS_AUTH_SECRET ? { authSecret: env.NEXUS_AUTH_SECRET } : {}),
    logLevel: (env.NEXUS_LOG_LEVEL ?? 'info') as NexusLogLevel,
    maxConcurrency: env.NEXUS_MAX_CONCURRENCY !== undefined ? Number(env.NEXUS_MAX_CONCURRENCY) : 4,
    rateLimitPerMin: env.NEXUS_RATE_LIMIT_PER_MIN !== undefined ? Number(env.NEXUS_RATE_LIMIT_PER_MIN) : 120,
    maxFileBytes: env.NEXUS_MAX_FILE_BYTES !== undefined ? Number(env.NEXUS_MAX_FILE_BYTES) : 5 * 1024 * 1024,
    stateDir: env.NEXUS_STATE_DIR ?? '.nexus-state',
  };

  return RuntimeConfigSchema.parse(raw);
}
