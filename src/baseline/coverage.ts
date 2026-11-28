import path from 'node:path';
import { readEvidenceJson } from './io.js';

/**
 * Coverage status from an istanbul/c8 `coverage-summary.json` (SPEC 2.3). Only the four `total.<metric>.pct` numbers are read; nothing else in the file is
 * looked at. `adequate` iff total.lines.pct >= weakCoveragePct. A missing file is `unknown`; an unparsable one is `unknown` plus the note COVERAGE_UNPARSABLE.
 * Coverage is a hint about test depth, not a proof of behaviour.
 */

export type CoverageStatus = 'adequate' | 'weak' | 'unknown';
export interface CoverageTotals { lines: number; statements: number; functions: number; branches: number }

export interface CoverageSummaryRead {
  status: CoverageStatus;
  totals?: CoverageTotals;
  /** True when the file exists but could not be used. */
  unparsable: boolean;
  /** True when the file does not exist. */
  missing: boolean;
}

export const COVERAGE_HINT = 'coverage is a hint about test depth, not a proof of behaviour';

const METRICS = ['lines', 'statements', 'functions', 'branches'] as const;

export function statusFor(linesPct: number, weakCoveragePct: number): CoverageStatus {
  return linesPct >= weakCoveragePct ? 'adequate' : 'weak';
}

function pct(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) return null;
  return Math.round(v * 100) / 100;
}

/** Read a coverage summary file (read-only). `weakCoveragePct` decides adequate versus weak. */
export function readCoverageSummary(file: string, weakCoveragePct: number): CoverageSummaryRead {
  const r = readEvidenceJson(file);
  if (r.status === 'missing') return { status: 'unknown', unparsable: false, missing: true };
  if (r.status === 'error') return { status: 'unknown', unparsable: true, missing: false };
  const root = r.value;
  const total = root !== null && typeof root === 'object' && !Array.isArray(root) ? (root as { total?: unknown }).total : undefined;
  if (total === null || typeof total !== 'object' || Array.isArray(total)) return { status: 'unknown', unparsable: true, missing: false };
  const totals: Partial<CoverageTotals> = {};
  for (const m of METRICS) {
    const entry = (total as Record<string, unknown>)[m];
    const value = entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? pct((entry as { pct?: unknown }).pct) : null;
    if (value === null) return { status: 'unknown', unparsable: true, missing: false };
    totals[m] = value;
  }
  const t = totals as CoverageTotals;
  return { status: statusFor(t.lines, weakCoveragePct), totals: t, unparsable: false, missing: false };
}

/** The `source` label stored in coverage.json: the default location, or the file's own name when it is a plain label, else `custom`. */
export function coverageSourceLabel(file: string, isDefault: boolean): string {
  if (isDefault) return 'coverage/coverage-summary.json';
  const base = path.basename(file);
  return /^[A-Za-z0-9 ._:/@+-]{1,80}$/.test(base) ? base : 'custom';
}
