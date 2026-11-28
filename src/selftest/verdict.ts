import type { CheckRecord, SelftestSummary, SelftestVerdict } from './types.js';

/** Counts per status (SPEC 6.4 `summary`). */
export function summarise(checks: readonly CheckRecord[]): SelftestSummary {
  const s: SelftestSummary = { ok: 0, warn: 0, fail: 0, notRun: 0 };
  for (const c of checks) s[c.status]++;
  return s;
}

/**
 * Verdict rules (fixtures/phase3/selftest/EXPECTED.md), first match wins:
 *  - FAIL: any check has status `fail` (a required check did not pass, or any check hung: TIMEOUT);
 *  - INCOMPLETE: a REQUIRED check is `notRun` (ST-03 is only required inside a bundle, so this means a prerequisite failed or a check was skipped);
 *  - PASS_WITH_WARNINGS: any `warn`;
 *  - PASS: otherwise (an optional `notRun`, such as ST-03 in a repo checkout, does not lower the verdict).
 */
export function decideVerdict(checks: readonly CheckRecord[]): SelftestVerdict {
  if (checks.some((c) => c.status === 'fail')) return 'FAIL';
  if (checks.some((c) => c.status === 'notRun' && c.required)) return 'INCOMPLETE';
  if (checks.some((c) => c.status === 'warn')) return 'PASS_WITH_WARNINGS';
  return 'PASS';
}

/** Exit code of a verdict: 0 for PASS and PASS_WITH_WARNINGS, 1 for FAIL and INCOMPLETE (usage errors are 2 and never reach a verdict). */
export function exitCodeFor(verdict: SelftestVerdict): 0 | 1 {
  return verdict === 'PASS' || verdict === 'PASS_WITH_WARNINGS' ? 0 : 1;
}
