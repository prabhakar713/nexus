import type { FleetService } from './registry.js';

/**
 * Weighted Jaccard similarity (SPEC 4.6 and ASSUMPTION A-12; constants live here so a team can tune them in one place).
 * Tokens: `node:<from>` 3, `fw:<name>` 2, `pm:<name>` 1, `tag:<tag>` 1, `dep:<keyDep>` 1.
 * similarity = sum(weights of shared tokens) / sum(weights of the union). Compared unrounded; printed with 4 decimals (round4).
 * The same function serves `nexus similar` (memory) with its own token set: pass tokens built by the caller.
 */

export const WEIGHTS = { node: 3, fw: 2, pm: 1, tag: 1, dep: 1 } as const;

export type TokenWeights = ReadonlyMap<string, number>;

function weightOf(token: string): number {
  const kind = token.slice(0, token.indexOf(':')) as keyof typeof WEIGHTS;
  return WEIGHTS[kind] ?? 1;
}

/** Tokens of a registered service. Unique, with their weights. */
export function serviceTokens(s: Pick<FleetService, 'from' | 'frameworks' | 'packageManager' | 'tags' | 'keyDeps'>): Map<string, number> {
  const out = new Map<string, number>();
  const add = (t: string): void => { out.set(t, weightOf(t)); };
  add(`node:${s.from}`);
  for (const f of s.frameworks) add(`fw:${f}`);
  if (s.packageManager !== null) add(`pm:${s.packageManager}`);
  for (const t of s.tags) add(`tag:${t}`);
  for (const d of s.keyDeps) add(`dep:${d}`);
  return out;
}

export interface Similarity { value: number; shared: string[] }

/** Weighted Jaccard of two token maps. Empty union gives 0. */
export function weightedJaccard(a: TokenWeights, b: TokenWeights): Similarity {
  let shared = 0;
  let union = 0;
  const sharedTokens: string[] = [];
  for (const [t, w] of a) {
    union += w;
    if (b.has(t)) { shared += w; sharedTokens.push(t); }
  }
  for (const [t, w] of b) if (!a.has(t)) union += w;
  return { value: union === 0 ? 0 : shared / union, shared: sharedTokens.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)) };
}

/** Rounds to 4 decimals for output. Comparisons always use the unrounded value. */
export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
