import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseYamlBounded } from './yaml-parse.js';
import { z } from 'zod';
import { allRecipeIds } from '../recipes/all.js';
import { upgradeSupport } from '../kb/index.js';

const ServiceSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  dependsOn: z.array(z.string()).optional(),
  from: z.number().int().optional(),
  to: z.number().int().optional(),
});

const ConfigSchema = z.object({
  version: z.literal(1),
  defaults: z.object({
    from: z.number().int(),
    to: z.number().int(),
    recipes: z.array(z.string()),
  }),
  services: z.array(ServiceSchema).min(1),
});

export interface ServiceConfig {
  name: string;
  path: string;
  dependsOn: string[];
  from: number;
  to: number;
  supportedUpgrade: boolean;
}

export interface NexusConfig {
  version: 1;
  defaults: { from: number; to: number; recipes: string[] };
  services: ServiceConfig[];
  order: string[];
}

export interface ConfigError { path: string; message: string }

type Raw = z.infer<typeof ConfigSchema>;

export function orderServices(config: { services: Array<{ name: string; dependsOn?: string[] }> }): string[] {
  const names = config.services.map((s) => s.name);
  const deps = new Map(config.services.map((s) => [s.name, [...(s.dependsOn ?? [])]]));
  const state = new Map<string, 'visiting' | 'done'>();
  const result: string[] = [];
  const stack: string[] = [];
  function visit(name: string): void {
    const st = state.get(name);
    if (st === 'done') return;
    if (st === 'visiting') throw new Error(`dependency cycle: ${[...stack, name].join(' -> ')}`);
    state.set(name, 'visiting');
    stack.push(name);
    for (const d of [...(deps.get(name) ?? [])].sort()) visit(d);
    stack.pop();
    state.set(name, 'done');
    result.push(name);
  }
  for (const name of [...names].sort()) visit(name);
  return result;
}

export function validateConfigText(text: string): { ok: true; config: NexusConfig } | { ok: false; errors: ConfigError[] } {
  let raw: unknown;
  try { raw = parseYamlBounded(text); } catch (e) {
    return { ok: false, errors: [{ path: '', message: e instanceof Error ? e.message : String(e) }] };
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
  }
  return normalise(parsed.data);
}

function normalise(data: Raw): { ok: true; config: NexusConfig } | { ok: false; errors: ConfigError[] } {
  const errors: ConfigError[] = [];
  const known = new Set(allRecipeIds());
  for (const id of data.defaults.recipes) {
    if (!known.has(id)) errors.push({ path: 'defaults.recipes', message: `unknown recipe: ${id}` });
  }
  const seen = new Set<string>();
  data.services.forEach((s, i) => {
    if (seen.has(s.name)) errors.push({ path: `services.${i}.name`, message: `duplicate service name: ${s.name}` });
    seen.add(s.name);
    if (/[\\/]/.test(s.name)) errors.push({ path: `services.${i}.name`, message: `service name must not contain a path separator: ${s.name}` });
    if (path.isAbsolute(s.path)) errors.push({ path: `services.${i}.path`, message: `path must be relative to the config file: ${s.path}` });
  });
  data.services.forEach((s, i) => {
    for (const d of s.dependsOn ?? []) {
      if (!seen.has(d)) errors.push({ path: `services.${i}.dependsOn`, message: `dependsOn names an unknown service: ${d}` });
    }
    const from = s.from ?? data.defaults.from;
    const to = s.to ?? data.defaults.to;
    if (!(to > from)) errors.push({ path: `services.${i}`, message: `to (${to}) must be greater than from (${from})` });
  });
  if (errors.length > 0) return { ok: false, errors };
  const services: ServiceConfig[] = data.services.map((s) => {
    const from = s.from ?? data.defaults.from;
    const to = s.to ?? data.defaults.to;
    return { name: s.name, path: s.path, dependsOn: [...(s.dependsOn ?? [])], from, to, supportedUpgrade: upgradeSupport(from, to).supported };
  });
  let order: string[];
  try {
    order = orderServices({ services });
  } catch (e) {
    return { ok: false, errors: [{ path: 'services', message: e instanceof Error ? e.message : String(e) }] };
  }
  return {
    ok: true,
    config: { version: 1, defaults: data.defaults, services, order },
  };
}

export function loadConfig(file: string): { ok: true; config: NexusConfig } | { ok: false; errors: ConfigError[] } {
  const text = readFileSync(file, 'utf8');
  return validateConfigText(text);
}

export function resolveServicePath(configFile: string, servicePath: string): string {
  return path.resolve(path.dirname(configFile), servicePath);
}
