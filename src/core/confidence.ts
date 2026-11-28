/**
 * Confidence labels (decision D15).
 * SAFE     the binding was proven through the symbol table to the Node.js module (import or require).
 * REVIEW   resolved, but the semantics may differ or the shape is one the recipe does not rewrite automatically.
 * UNPROVEN could not be resolved: dynamic or computed require, spread, unknown receiver, undeclared name.
 */
export type Confidence = 'SAFE' | 'REVIEW' | 'UNPROVEN';
export const CONFIDENCE_ORDER: Confidence[] = ['SAFE', 'REVIEW', 'UNPROVEN'];

/** The weaker (less certain) of two labels. */
export function weaker(a: Confidence, b: Confidence): Confidence {
  return CONFIDENCE_ORDER.indexOf(a) >= CONFIDENCE_ORDER.indexOf(b) ? a : b;
}

export type Verdict = 'CLEAN' | 'FINDINGS' | 'INCONCLUSIVE';

export interface Coverage {
  /** Candidate sites that were resolved (SAFE or REVIEW). */
  resolved: number;
  /** Every candidate site: findings plus sites that could not be resolved. */
  total: number;
  /** resolved / total, 4 decimals. 1 when there are no candidate sites. */
  ratio: number;
  byConfidence: Record<Confidence, number>;
  files: { total: number; analysed: number; skipped: number; errored: number };
}

export function countByConfidence(items: Array<{ confidence: Confidence }>): Record<Confidence, number> {
  const out: Record<Confidence, number> = { SAFE: 0, REVIEW: 0, UNPROVEN: 0 };
  for (const i of items) out[i.confidence]++;
  return out;
}

export function buildCoverage(items: Array<{ confidence: Confidence }>, files: Coverage['files']): Coverage {
  const byConfidence = countByConfidence(items);
  const total = items.length;
  const resolved = byConfidence.SAFE + byConfidence.REVIEW;
  return { resolved, total, ratio: total === 0 ? 1 : Math.round((resolved / total) * 10000) / 10000, byConfidence, files };
}

/**
 * CLEAN is returned only when nothing was found AND nothing is unknown.
 * FINDINGS: at least one resolved (SAFE or REVIEW) finding exists. `complete` says whether anything is still unknown.
 * INCONCLUSIVE: no resolved finding, but an UNPROVEN site, a skipped file or an errored file means the scan cannot say "clean".
 */
export function decideVerdict(input: { resolvedFindings: number; unproven: number; skipped: number; errored: number }): { verdict: Verdict; complete: boolean } {
  const complete = input.unproven === 0 && input.skipped === 0 && input.errored === 0;
  if (input.resolvedFindings > 0) return { verdict: 'FINDINGS', complete };
  return { verdict: complete ? 'CLEAN' : 'INCONCLUSIVE', complete };
}
