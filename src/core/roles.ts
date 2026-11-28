import { userInfo } from 'node:os';

/**
 * Roles and name validators shared by baseline (F2), fleet (F4) and memory (F5) (T40, SPEC phase 3 section 0.10).
 * A name is an unauthenticated string: an approval record is an attestation, not authentication. Every approval output carries
 * `identityVerified: false` (IDENTITY_VERIFIED), because the hash chain proves order and tamper evidence, not who typed the name.
 * This module reads process.env (NEXUS_ACTOR) and the OS user name; it lives outside src/recipes and src/detect.
 */

/** Roles that can appear in fleet.json `roles`. */
export const FLEET_ROLES = ['engineer', 'domain-owner', 'service-owner', 'qa', 'security', 'release-manager', 'operations'] as const;
/** The memory store adds `steward` (memory.json `roles`, which also lists `service-owner`). */
export const MEMORY_ROLES = ['steward', 'service-owner'] as const;
export const ALL_ROLES = [...FLEET_ROLES, 'steward'] as const;

export type FleetRole = (typeof FLEET_ROLES)[number];
export type Role = (typeof ALL_ROLES)[number];
/** role -> user names. Missing roles mean nobody holds them. */
export type RoleMap = Partial<Record<Role, string[]>>;

export const IDENTITY_VERIFIED = false as const;

/** Flag value shapes (SPEC 4.5). A value that does not match is refused with LABEL_REJECTED and never echoed. */
export const NAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;
export const TICKET_RE = /^[A-Za-z0-9._:-]{1,64}$/;
export const APPROVAL_REF_RE = TICKET_RE;
export const REASON_CODE_RE = /^[A-Z0-9_]{3,40}$/;

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ALL_ROLES as readonly string[]).includes(v);
export const isFleetRole = (v: unknown): v is FleetRole => typeof v === 'string' && (FLEET_ROLES as readonly string[]).includes(v);
export const isName = (v: unknown): v is string => typeof v === 'string' && NAME_RE.test(v);
export const isTicket = (v: unknown): v is string => typeof v === 'string' && TICKET_RE.test(v);
export const isApprovalRef = (v: unknown): v is string => typeof v === 'string' && APPROVAL_REF_RE.test(v);
export const isReasonCode = (v: unknown): v is string => typeof v === 'string' && REASON_CODE_RE.test(v);

/** The actor of a write: the --actor value, else NEXUS_ACTOR, else the OS user name. The result is NOT validated; use isName. */
export function resolveActor(explicit?: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  if (explicit !== undefined && explicit !== '') return explicit;
  const fromEnv = env.NEXUS_ACTOR;
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  try { return userInfo().username; } catch { return ''; }
}

/** Roles a name holds (sorted by role name). */
export function rolesOf(map: RoleMap, name: string): Role[] {
  return (Object.keys(map) as Role[]).filter((r) => isRole(r) && (map[r] ?? []).includes(name)).sort();
}

export function holdsRole(map: RoleMap, name: string, role: Role): boolean {
  return (map[role] ?? []).includes(name);
}

/** Names holding a role (sorted, unique). */
export function usersWithRole(map: RoleMap, role: Role): string[] {
  return [...new Set(map[role] ?? [])].sort();
}

export interface RoleMapProblem { path: string; message: string }

/**
 * Validate a `roles` object read from fleet.json or memory.json. Unknown role names, non-array values, names that fail NAME_RE and duplicate names
 * inside one role are problems (`[{path, message}]`, the style of `config validate`). `allowed` is the set of role names the file may use.
 */
export function parseRoleMap(value: unknown, allowed: readonly Role[] = ALL_ROLES): { roles: RoleMap; problems: RoleMapProblem[] } {
  const problems: RoleMapProblem[] = [];
  const roles: RoleMap = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { roles, problems: [{ path: 'roles', message: 'must be an object of role -> list of names' }] };
  for (const [role, names] of Object.entries(value as Record<string, unknown>)) {
    if (!isRole(role) || !allowed.includes(role)) { problems.push({ path: `roles.${role}`, message: 'unknown role' }); continue; }
    if (!Array.isArray(names)) { problems.push({ path: `roles.${role}`, message: 'must be a list of names' }); continue; }
    const seen = new Set<string>();
    const ok: string[] = [];
    names.forEach((n, i) => {
      if (!isName(n)) problems.push({ path: `roles.${role}[${i}]`, message: 'not a valid name (letters, digits, . _ @ -, at most 64)' });
      else if (seen.has(n)) problems.push({ path: `roles.${role}[${i}]`, message: 'duplicate name' });
      else { seen.add(n); ok.push(n); }
    });
    roles[role] = ok;
  }
  return { roles, problems };
}
