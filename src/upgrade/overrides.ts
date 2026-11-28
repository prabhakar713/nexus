/**
 * Override flags of `nexus upgrade` (T53 part a, UX design 01 section 3 and 04 section 8). PRIVATE to src/upgrade.
 * The four flags below are human acts. They have NO short alias, NO environment variable and NO config-file equivalent, so a deny rule in
 * the AI assistant's settings can match every spelling. When NEXUS_FORBID_OVERRIDES is set to 1 (or true, yes, on) NEXUS itself refuses
 * them with NX-E120. The control is aimed at the AI, not at the accountable person: a person can unset the variable in their own terminal.
 */
import { UpgradeRefusal } from './messages.js';

export const OVERRIDE_FLAGS = ['--yes', '--accept-dep', '--accept-baseline-failure', '--restart'] as const;

export interface OverrideArgs {
  yes?: boolean;
  acceptDep?: string[];
  acceptBaselineFailure?: string;
  restart?: boolean;
}

export function overridesForbidden(env: Record<string, string | undefined>): boolean {
  const v = (env.NEXUS_FORBID_OVERRIDES ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/** The override flags this command line uses, in a fixed order. */
export function usedOverrides(a: OverrideArgs): string[] {
  const used: string[] = [];
  if (a.yes === true) used.push('--yes');
  if (a.acceptDep !== undefined && a.acceptDep.length > 0) used.push('--accept-dep');
  if (a.acceptBaselineFailure !== undefined) used.push('--accept-baseline-failure');
  if (a.restart === true) used.push('--restart');
  return used;
}

/** Refuses with NX-E120 when overrides are disabled in this session and one of them is used. The message names the flag, never a value. */
export function assertOverridesAllowed(a: OverrideArgs, env: Record<string, string | undefined>): void {
  if (!overridesForbidden(env)) return;
  const used = usedOverrides(a);
  if (used.length === 0) return;
  throw new UpgradeRefusal('NX-E120', `Overrides are disabled in this session, so ${used[0]} cannot be used.`);
}
