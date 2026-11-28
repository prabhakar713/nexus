import path from 'node:path';
import { z } from 'zod';
import { isInside } from '../core/inside.js';
import { FLEET_ROLES, NAME_RE, parseRoleMap, type RoleMap } from '../core/roles.js';

/**
 * The fleet registry `fleet.json` (T44, SPEC 4.2): validation (unknown keys, cycles, unknown dependencies, duplicates), typed access, location checks.
 * Free-text fields do not exist: every string is a name, a token or a path. Problems are `[{path, message}]` like `config validate`; a message never echoes a value.
 */

export const SERVICE_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
export const FLEET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A short token: framework, package manager, tag, key dependency. */
export const TOKEN_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/-]{0,79}$/;

export type ApprovalMode = 'recorded-by-engineer' | 'self-recorded';

export interface FleetPolicy {
  maxInProgress: number;
  allowParallel: boolean;
  blockedFreesSlot: boolean;
  requireDependenciesCertified: boolean;
  separationOfDuties: boolean;
  approvalMode: ApprovalMode;
}

export interface FleetService {
  name: string;
  path: string;
  dependsOn: string[];
  from: number;
  risk: number;
  frameworks: string[];
  packageManager: string | null;
  tags: string[];
  keyDeps: string[];
}

export interface FleetRegistry {
  schema: 1;
  fleetId: string;
  policy: FleetPolicy;
  roles: RoleMap;
  /** Sorted by name (code-unit order). */
  services: FleetService[];
}

export interface RegistryProblem { path: string; message: string }

export const DEFAULT_POLICY: FleetPolicy = {
  maxInProgress: 1,
  allowParallel: false,
  blockedFreesSlot: false,
  requireDependenciesCertified: true,
  separationOfDuties: true,
  approvalMode: 'recorded-by-engineer',
};

const token = z.string().regex(TOKEN_RE);

const policySchema = z.strictObject({
  maxInProgress: z.number().int().min(1).max(100).default(DEFAULT_POLICY.maxInProgress),
  allowParallel: z.boolean().default(DEFAULT_POLICY.allowParallel),
  blockedFreesSlot: z.boolean().default(DEFAULT_POLICY.blockedFreesSlot),
  requireDependenciesCertified: z.boolean().default(DEFAULT_POLICY.requireDependenciesCertified),
  separationOfDuties: z.boolean().default(DEFAULT_POLICY.separationOfDuties),
  approvalMode: z.enum(['recorded-by-engineer', 'self-recorded']).default(DEFAULT_POLICY.approvalMode),
});

const serviceSchema = z.strictObject({
  name: z.string().regex(SERVICE_NAME_RE).max(64),
  path: z.string().min(1).max(300).refine((p) => !/[\u0000-\u001f]/.test(p), { message: 'must not contain control characters' }),
  dependsOn: z.array(z.string()).default([]),
  from: z.number().int().min(14).max(23),
  risk: z.number().int().min(1).max(5),
  frameworks: z.array(token).default([]),
  packageManager: token.nullable().default(null),
  tags: z.array(token).default([]),
  keyDeps: z.array(token).default([]),
});

const fleetSchema = z.strictObject({
  schema: z.literal(1),
  fleetId: z.string().regex(FLEET_ID_RE),
  synthetic: z.boolean().optional(),
  policy: policySchema.default(DEFAULT_POLICY),
  roles: z.unknown(),
  services: z.array(serviceSchema).min(1),
});

function pathString(parts: readonly PropertyKey[]): string {
  let out = '';
  for (const p of parts) {
    if (typeof p === 'number') out += `[${p}]`;
    else out += out === '' ? String(p) : `.${String(p)}`;
  }
  return out === '' ? '$' : out;
}

/** Parses and validates the text of fleet.json. */
export function parseFleetJson(text: string): { ok: true; fleet: FleetRegistry } | { ok: false; problems: RegistryProblem[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, problems: [{ path: '$', message: 'fleet.json is not valid JSON' }] };
  }
  const problems: RegistryProblem[] = [];
  const parsed = fleetSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const k of (issue as { keys: string[] }).keys) {
          const safe = /^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>';
          problems.push({ path: pathString([...issue.path, safe]), message: 'unknown key' });
        }
      } else problems.push({ path: pathString(issue.path), message: issue.message });
    }
    // roles are validated below even when the shape failed elsewhere, so one run reports everything
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && 'roles' in raw) problems.push(...parseRoleMap((raw as { roles: unknown }).roles, FLEET_ROLES).problems);
    return { ok: false, problems: dedupe(problems) };
  }
  const data = parsed.data;
  const { roles, problems: roleProblems } = parseRoleMap(data.roles, FLEET_ROLES);
  problems.push(...roleProblems);
  const services = data.services;
  const names = new Map<string, number>();
  services.forEach((s, i) => {
    if (names.has(s.name)) problems.push({ path: `services[${i}].name`, message: 'duplicate service name' });
    else names.set(s.name, i);
  });
  services.forEach((s, i) => {
    const seen = new Set<string>();
    s.dependsOn.forEach((d, j) => {
      if (!SERVICE_NAME_RE.test(d) || !names.has(d)) problems.push({ path: `services[${i}].dependsOn[${j}]`, message: 'unknown dependency (not a service of this registry)' });
      else if (d === s.name) problems.push({ path: `services[${i}].dependsOn[${j}]`, message: 'a service cannot depend on itself' });
      else if (seen.has(d)) problems.push({ path: `services[${i}].dependsOn[${j}]`, message: 'duplicate dependency' });
      seen.add(d);
    });
  });
  const cycle = findCycle(services);
  if (cycle !== null) problems.push({ path: `services[${names.get(cycle[0]!) ?? 0}].dependsOn`, message: `dependency cycle: ${cycle.join(' -> ')}` });
  if (problems.length > 0) return { ok: false, problems: dedupe(problems) };
  const sorted = [...services].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    ok: true,
    fleet: { schema: 1, fleetId: data.fleetId, policy: data.policy, roles, services: sorted },
  };
}

function dedupe(problems: RegistryProblem[]): RegistryProblem[] {
  const seen = new Set<string>();
  return problems.filter((p) => { const k = `${p.path}\u0000${p.message}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** The first dependency cycle as a closed name list ("a -> b -> a"), or null. Unknown names are ignored here (reported separately). */
export function findCycle(services: ReadonlyArray<Pick<FleetService, 'name' | 'dependsOn'>>): string[] | null {
  const deps = new Map(services.map((s) => [s.name, s.dependsOn]));
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (n: string): string[] | null => {
    state.set(n, 1);
    stack.push(n);
    for (const d of deps.get(n) ?? []) {
      if (!deps.has(d)) continue;
      if (state.get(d) === 1) return [...stack.slice(stack.indexOf(d)), d];
      if (state.get(d) === undefined) { const c = visit(d); if (c) return c; }
    }
    stack.pop();
    state.set(n, 2);
    return null;
  };
  for (const s of [...services].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (state.get(s.name) === undefined) { const c = visit(s.name); if (c) return c; }
  }
  return null;
}

/** The effective cap of services in progress: `maxInProgress` only when parallel work is allowed, otherwise 1. */
export function effectiveCap(policy: FleetPolicy): number {
  return policy.allowParallel ? policy.maxInProgress : 1;
}

export function serviceDir(fleetDir: string, svc: Pick<FleetService, 'path'>): string {
  return path.resolve(fleetDir, svc.path);
}

/**
 * FLEET_INSIDE_SERVICE: the fleet folder must not be inside a service directory and no service directory may be inside the fleet folder.
 * Returns the names of the services that conflict.
 */
export function locationConflicts(fleetDir: string, registry: FleetRegistry): string[] {
  const out: string[] = [];
  for (const s of registry.services) {
    const dir = serviceDir(fleetDir, s);
    if (isInside(dir, fleetDir) || isInside(fleetDir, dir)) out.push(s.name);
  }
  return out;
}

/** True for a valid service name (also used by memory for service ids). */
export const isServiceName = (v: unknown): v is string => typeof v === 'string' && SERVICE_NAME_RE.test(v) && v.length <= 64;
export { NAME_RE };
