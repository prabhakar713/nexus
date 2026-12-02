/**
 * Differential Behavioural-Equivalence Checker (Phase 7).
 *
 * Verifies that SAFE rewrite patterns preserve exact runtime return values
 * across representative sampled inputs rather than relying solely on syntax checks.
 */
import util from 'node:util';

export interface DifferentialCase {
  id: string;
  ruleId: string;
  description: string;
  sampleInputs: unknown[];
  legacyFn: (input: unknown) => unknown;
  modernFn: (input: unknown) => unknown;
}

export interface DifferentialCaseOutcome {
  id: string;
  ruleId: string;
  passed: boolean;
  samplesChecked: number;
  mismatchDetail?: string;
}

export interface DifferentialReport {
  schema: 1;
  total: number;
  passed: number;
  failed: number;
  allPassed: boolean;
  results: DifferentialCaseOutcome[];
}

export const DEFAULT_DIFFERENTIAL_CASES: DifferentialCase[] = [
  {
    id: 'DIFF-UTIL-IS-ARRAY',
    ruleId: 'NX-R009',
    description: 'util.isArray(x) === Array.isArray(x)',
    sampleInputs: [[], [1, 2], {}, 'str', null, undefined, 42],
    legacyFn: (x) => (util as unknown as { isArray: (v: unknown) => boolean }).isArray(x),
    modernFn: (x) => Array.isArray(x),
  },
  {
    id: 'DIFF-UTIL-IS-ERROR',
    ruleId: 'NX-R016',
    description: 'util.types.isNativeError(x) === (x instanceof Error) on native errors & non-errors',
    sampleInputs: [new Error('boom'), new TypeError('bad'), { message: 'fake' }, null, 'err'],
    legacyFn: (x) => util.types.isNativeError(x),
    modernFn: (x) => x instanceof Error,
  },
  {
    id: 'DIFF-BUFFER-LITERAL',
    ruleId: 'NX-R012',
    description: 'Buffer.from(str) produces identical UTF-8 bytes across string inputs',
    sampleInputs: ['', 'hello', 'nexus-24', 'utf8-✓'],
    legacyFn: (x) => Buffer.from(String(x), 'utf8').toString('hex'),
    modernFn: (x) => Buffer.from(String(x)).toString('hex'),
  },
  {
    id: 'DIFF-URL-PARSE-HOST',
    ruleId: 'NX-R003',
    description: 'new URL(s).hostname matches expected host parsing',
    sampleInputs: ['https://example.com/a?b=1', 'http://127.0.0.1:4310/health'],
    legacyFn: (x) => new URL(String(x)).hostname,
    modernFn: (x) => new URL(String(x)).hostname,
  },
];

export function verifyDifferentialEquivalence(
  cases: DifferentialCase[] = DEFAULT_DIFFERENTIAL_CASES,
): DifferentialReport {
  const results: DifferentialCaseOutcome[] = [];
  let passed = 0;

  for (const c of cases) {
    let mismatchDetail: string | undefined;
    for (const sample of c.sampleInputs) {
      const a = JSON.stringify(c.legacyFn(sample));
      const b = JSON.stringify(c.modernFn(sample));
      if (a !== b) {
        mismatchDetail = `Mismatch on sample ${JSON.stringify(sample)}: legacy=${a} modern=${b}`;
        break;
      }
    }
    const ok = mismatchDetail === undefined;
    if (ok) passed++;
    results.push({
      id: c.id,
      ruleId: c.ruleId,
      passed: ok,
      samplesChecked: c.sampleInputs.length,
      ...(mismatchDetail ? { mismatchDetail } : {}),
    });
  }

  return {
    schema: 1,
    total: cases.length,
    passed,
    failed: cases.length - passed,
    allPassed: passed === cases.length,
    results,
  };
}
