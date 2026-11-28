import { FACT_KINDS, addDays, type Fact, type MemoryPolicy } from './schema.js';

/**
 * Status derivation of a fact at `--now` (T45, SPEC 5.2 G-M4 and G-M5, 5.3).
 *  - expired:   `now >= expiresAt` (exclusive of the instant). Expired facts are history: invisible to `similar`, `suggest` and to confirmation counting.
 *  - trusted:   the file says trusted AND the evidence supports it: an owner sign-off, or (for the confirmable types) distinct confirming service ids >=
 *               requiredConfirmations. Never for an `uncertified` fact. A hand edit of `status` alone therefore grants nothing.
 *  - candidate: everything else.
 * `expired` is never stored; it is derived here.
 */
export type FactStatus = 'candidate' | 'trusted' | 'expired';

/** Distinct confirming services: dependency facts count `confirmations`, finding facts count `services`; profile and effort facts are not confirmable (0). */
export function confirmingServices(f: Fact): string[] {
  if (f.type === 'dependency-observation') return [...new Set(f.confirmations.map((c) => c.service))].sort();
  if (f.type === 'finding-outcome') return [...new Set(f.services)].sort();
  return [];
}

export const isConfirmable = (f: Fact): boolean => f.type === 'dependency-observation' || f.type === 'finding-outcome';

/** True when the evidence in the fact supports trust under the given policy. */
export function supportsTrust(f: Fact, policy: Pick<MemoryPolicy, 'requiredConfirmations'>): boolean {
  if (f.uncertified === true) return false;
  if (f.ownerSignoff !== null) return true;
  return isConfirmable(f) && confirmingServices(f).length >= policy.requiredConfirmations;
}

export function isExpired(f: Fact, nowMs: number): boolean {
  return nowMs >= Date.parse(f.expiresAt);
}

export function statusAt(f: Fact, nowMs: number, policy: Pick<MemoryPolicy, 'requiredConfirmations'>): FactStatus {
  if (isExpired(f, nowMs)) return 'expired';
  return f.status === 'trusted' && supportsTrust(f, policy) ? 'trusted' : 'candidate';
}

/** A fact that `similar` and `suggest` may use: trusted and not expired. */
export const isUsable = (f: Fact, nowMs: number, policy: Pick<MemoryPolicy, 'requiredConfirmations'>): boolean => statusAt(f, nowMs, policy) === 'trusted';

/** The expiry of a fact observed or reconfirmed at `at`: `at + expiryDays[type]`. */
export function expiryFrom(f: Pick<Fact, 'type'>, at: string, policy: Pick<MemoryPolicy, 'expiryDays'>): string {
  return addDays(at, policy.expiryDays[FACT_KINDS[f.type].expiryKey]);
}
