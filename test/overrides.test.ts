/** T56: NEXUS_FORBID_OVERRIDES support (UX design 04 section 8, 01 section 3). */
import { describe, it, expect } from 'vitest';
import { OVERRIDE_FLAGS, assertOverridesAllowed, overrideFlagsIn, overridesForbidden } from '../src/core/overrides.js';
import { NexusRefusal, entryFor } from '../src/core/error-catalogue.js';

describe('assertOverridesAllowed', () => {
  const on = { NEXUS_FORBID_OVERRIDES: '1' };
  it('refuses each of the four override flags with NX-E120 when NEXUS_FORBID_OVERRIDES=1', () => {
    expect([...OVERRIDE_FLAGS]).toEqual(['--yes', '--accept-dep', '--accept-baseline-failure', '--restart']);
    for (const f of OVERRIDE_FLAGS) {
      let err: unknown;
      try { assertOverridesAllowed([f], on); } catch (e) { err = e; }
      expect(err, f).toBeInstanceOf(NexusRefusal);
      expect((err as NexusRefusal).code).toBe('NX-E120');
      expect((err as NexusRefusal).message).toContain(f);
      expect((err as NexusRefusal).message).toMatch(/\nNext: Ask the engineer/);
    }
    expect(entryFor('NX-E120')!.exit).toBe(2);
  });
  it('does nothing when the variable is unset, empty, 0 or anything but 1', () => {
    for (const v of [undefined, '', '0', 'true', 'yes', ' 1']) expect(() => assertOverridesAllowed(['--yes', '--restart'], { NEXUS_FORBID_OVERRIDES: v })).not.toThrow();
    expect(overridesForbidden({ NEXUS_FORBID_OVERRIDES: '1' })).toBe(true);
    expect(overridesForbidden({})).toBe(false);
  });
  it('flags that are not overrides pass; --flag=value forms count; names are listed in a stable order', () => {
    expect(() => assertOverridesAllowed(['--apply', '--execute', '--commit', '--ticket', 'CHG1'], on)).not.toThrow();
    expect(overrideFlagsIn(['--accept-dep=left-pad', '--yes'])).toEqual(['--yes', '--accept-dep']);
    expect(() => assertOverridesAllowed(['--accept-baseline-failure=reason here'], on)).toThrow(/NX-E120/);
    let msg = '';
    try { assertOverridesAllowed(['--restart', '--yes'], on); } catch (e) { msg = (e as Error).message; }
    expect(msg.split('\n')[0]).toBe('NX-E120: Overrides are disabled in this session (--yes, --restart).');
  });
  it('there are no short aliases: -y is not an override and the list holds long names only', () => {
    expect(OVERRIDE_FLAGS.every((f) => f.startsWith('--'))).toBe(true);
    expect(overrideFlagsIn(['-y'])).toEqual([]);
  });
  it('never prints the value of an --accept-dep or reason flag', () => {
    let msg = '';
    try { assertOverridesAllowed(['--accept-dep=FAKE_SECRET_DO_NOT_LEAK_1A2B', '--accept-baseline-failure=FAKE_SECRET_DO_NOT_LEAK_3C4D'], on); } catch (e) { msg = (e as Error).message; }
    expect(msg).toContain('--accept-dep');
    expect(msg).not.toContain('FAKE_SECRET');
  });
  it('uses process.env by default', () => {
    const prev = process.env.NEXUS_FORBID_OVERRIDES;
    process.env.NEXUS_FORBID_OVERRIDES = '1';
    try { expect(() => assertOverridesAllowed(['--yes'])).toThrow(/NX-E120/); } finally { if (prev === undefined) delete process.env.NEXUS_FORBID_OVERRIDES; else process.env.NEXUS_FORBID_OVERRIDES = prev; }
    expect(() => assertOverridesAllowed(['--yes'])).not.toThrow();
  });
});
