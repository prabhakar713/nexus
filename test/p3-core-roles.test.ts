import { describe, it, expect } from 'vitest';
import {
  ALL_ROLES, FLEET_ROLES, IDENTITY_VERIFIED, holdsRole, isApprovalRef, isFleetRole, isName, isReasonCode, isRole, isTicket, parseRoleMap, resolveActor, rolesOf, usersWithRole,
} from '../src/core/roles.js';
import { readFixture } from './phase3-helpers.js';

// T40 (SPEC 0.10): role vocabulary and the flag value shapes.
describe('roles', () => {
  it('the vocabulary: seven fleet roles plus steward', () => {
    expect([...FLEET_ROLES]).toEqual(['engineer', 'domain-owner', 'service-owner', 'qa', 'security', 'release-manager', 'operations']);
    expect([...ALL_ROLES]).toEqual([...FLEET_ROLES, 'steward']);
    expect(isRole('steward')).toBe(true);
    expect(isFleetRole('steward')).toBe(false);
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
  it('identityVerified is always false', () => {
    expect(IDENTITY_VERIFIED).toBe(false);
  });
  it('lookups against the fleet.json fixture', () => {
    const fleet = JSON.parse(readFixture('fleet', 'fleet.json')) as { roles: unknown };
    const { roles, problems } = parseRoleMap(fleet.roles, FLEET_ROLES);
    expect(problems).toEqual([]);
    expect(holdsRole(roles, 'synthetic.serviceowner', 'service-owner')).toBe(true);
    expect(holdsRole(roles, 'synthetic.engineer1', 'qa')).toBe(false);
    expect(rolesOf(roles, 'synthetic.qa')).toEqual(['qa']);
    expect(rolesOf(roles, 'nobody')).toEqual([]);
    expect(usersWithRole(roles, 'engineer')).toEqual(['synthetic.engineer1', 'synthetic.engineer2']);
    expect(usersWithRole(roles, 'steward')).toEqual([]);
  });
  it('lookups against the memory.json fixture (steward and service-owner only)', () => {
    const mem = JSON.parse(readFixture('memory-store', 'memory.json')) as { roles: unknown };
    const { roles, problems } = parseRoleMap(mem.roles, ['steward', 'service-owner']);
    expect(problems).toEqual([]);
    expect(holdsRole(roles, 'synthetic.steward', 'steward')).toBe(true);
    // the same file is rejected where steward is not allowed (fleet.json)
    expect(parseRoleMap(mem.roles, FLEET_ROLES).problems).toEqual([{ path: 'roles.steward', message: 'unknown role' }]);
  });
  it('a person with two roles', () => {
    const { roles } = parseRoleMap({ qa: ['x'], security: ['x', 'y'] });
    expect(rolesOf(roles, 'x')).toEqual(['qa', 'security']);
  });
  it('parseRoleMap reports unknown roles, non-arrays, bad and duplicate names, and a non-object, as [{path, message}]', () => {
    const r = parseRoleMap({ engineer: ['ok', 'bad name', 'ok', 5], boss: ['a'], qa: 'x' });
    expect(r.problems).toEqual([
      { path: 'roles.engineer[1]', message: expect.stringContaining('not a valid name') },
      { path: 'roles.engineer[2]', message: 'duplicate name' },
      { path: 'roles.engineer[3]', message: expect.stringContaining('not a valid name') },
      { path: 'roles.boss', message: 'unknown role' },
      { path: 'roles.qa', message: 'must be a list of names' },
    ]);
    expect(r.roles.engineer).toEqual(['ok']);
    for (const bad of [null, [], 'x', 3]) expect(parseRoleMap(bad).problems).toEqual([{ path: 'roles', message: 'must be an object of role -> list of names' }]);
  });
  it('value shapes: names, tickets and approval refs, reason codes (SPEC 4.5)', () => {
    for (const ok of ['synthetic.engineer1', 'a@b.c', 'A-1_x', 'x'.repeat(64)]) expect(isName(ok), ok).toBe(true);
    for (const bad of ['', 'a b', 'x'.repeat(65), 'a/b', 'a;b', '$(x)', 'caf\u00e9', 'a\nb']) expect(isName(bad), bad).toBe(false);
    for (const ok of ['CHG-SYN-0001', 'APR:2026.11-1', 'a_b']) { expect(isTicket(ok)).toBe(true); expect(isApprovalRef(ok)).toBe(true); }
    for (const bad of ['', 'a b', 'a@b', 'x'.repeat(65)]) expect(isTicket(bad)).toBe(false);
    for (const ok of ['SYN_TEST', 'ABC', 'A1_B2']) expect(isReasonCode(ok), ok).toBe(true);
    for (const bad of ['ab', 'lower_case', 'HAS SPACE', 'X'.repeat(41), 'A-B']) expect(isReasonCode(bad), bad).toBe(false);
    expect(isName(5)).toBe(false);
  });
  it('resolveActor: explicit, then NEXUS_ACTOR, then the OS user name', () => {
    expect(resolveActor('alice', { NEXUS_ACTOR: 'bob' })).toBe('alice');
    expect(resolveActor(undefined, { NEXUS_ACTOR: 'bob' })).toBe('bob');
    expect(resolveActor('', { NEXUS_ACTOR: 'bob' })).toBe('bob');
    const os = resolveActor(undefined, {});
    expect(typeof os).toBe('string');
    expect(os.length).toBeGreaterThan(0);
  });
});
