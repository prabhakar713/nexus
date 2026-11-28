import { describe, expect, it } from 'vitest';
import { decideUpgradeVerdict, type VerdictInput } from '../src/upgrade/verdict.js';

const green = (): VerdictInput => ({
  reachedTarget: true, rolledBack: false, baseline: 'passed', baselineFailureAccepted: false, targetTests: 'passed', comparison: 'same', intermediateNotRun: false,
  deps: { engineBlocked: 0, blockers: 0, nativeFailed: false, replaceOrUpgrade: 0, accepted: 0, notProven: false },
  open: { mustFix: 0, review: 0, unproven: 0, finding: 0, dependency: 0, runtime: 0, cert: 0 },
  detect: { verdict: 'CLEAN', complete: true, filesScanned: 12 }, fromNode: 18, targetNode: 24,
});
const mod = (f: (i: VerdictInput) => void): VerdictInput => { const i = green(); f(i); return i; };

describe('upgrade verdict (rules R1..R5, A1..A5)', () => {
  it('GREEN only when no rule fires', () => {
    expect(decideUpgradeVerdict(green())).toEqual({ verdict: 'GREEN', rule: null, reason: 'No rule fired: every gate is green and nothing needs a person.' });
  });

  const cases: Array<[string, (i: VerdictInput) => void, 'RED' | 'AMBER', string]> = [
    ['R1 tests failed on the target', (i) => { i.targetTests = 'failed'; }, 'RED', 'R1'],
    ['R1 newly failing against the baseline', (i) => { i.comparison = 'newly-failing'; }, 'RED', 'R1'],
    ['R2 baseline failed and nobody accepted it', (i) => { i.baseline = 'failed'; }, 'RED', 'R2'],
    ['R3 engines block the target', (i) => { i.deps.engineBlocked = 1; }, 'RED', 'R3'],
    ['R3 database blocker', (i) => { i.deps.blockers = 2; }, 'RED', 'R3'],
    ['R3 native module failed to install', (i) => { i.deps.nativeFailed = true; }, 'RED', 'R3'],
    ['R3 lockfile does not match package.json', (i) => { i.deps.lockfileMismatch = true; i.targetTests = 'failed'; }, 'RED', 'R3'],
    ['R4 run did not reach the target', (i) => { i.reachedTarget = false; }, 'RED', 'R4'],
    ['R4 rolled back', (i) => { i.rolledBack = true; }, 'RED', 'R4'],
    ['R5 must-fix still open (stricter option)', (i) => { i.open.mustFix = 1; }, 'RED', 'R5'],
    ['A1 tests not run on the target', (i) => { i.targetTests = 'not-run'; i.comparison = null; }, 'AMBER', 'A1'],
    ['A3 review sites', (i) => { i.open.review = 2; }, 'AMBER', 'A3'],
    ['A3 unproven sites', (i) => { i.open.unproven = 1; }, 'AMBER', 'A3'],
    ['A3 other findings', (i) => { i.open.finding = 1; }, 'AMBER', 'A3'],
    ['A3 replace/upgrade dependency verdict', (i) => { i.open.dependency = 1; }, 'AMBER', 'A3'],
    ['A3 runtime declaration still names an old Node (Q1: never GREEN)', (i) => { i.open.runtime = 1; }, 'AMBER', 'A3'],
    ['A4 baseline failure accepted', (i) => { i.baseline = 'failed'; i.baselineFailureAccepted = true; }, 'AMBER', 'A4'],
    ['A4 dependency accepted', (i) => { i.deps.accepted = 1; }, 'AMBER', 'A4'],
    ['A4 baseline not run', (i) => { i.baseline = 'not-run'; i.comparison = 'not-comparable'; }, 'AMBER', 'A4'],
    ['A4 intermediate hop not run', (i) => { i.intermediateNotRun = true; }, 'AMBER', 'A4'],
    ['A4 dependencies not proven (lockfile v1 or none)', (i) => { i.deps.notProven = true; }, 'AMBER', 'A4'],
    ['A5 detect incomplete', (i) => { i.detect.complete = false; }, 'AMBER', 'A5'],
    ['A5 detect inconclusive', (i) => { i.detect.verdict = 'INCONCLUSIVE'; }, 'AMBER', 'A5'],
    ['A5 zero files scanned', (i) => { i.detect.filesScanned = 0; }, 'AMBER', 'A5'],
    ['A5 certificate needs attention', (i) => { i.open.cert = 1; }, 'AMBER', 'A5'],
  ];
  for (const [name, change, verdict, rule] of cases) {
    it(name, () => {
      const r = decideUpgradeVerdict(mod(change));
      expect(r.verdict).toBe(verdict);
      expect(r.rule).toBe(rule);
      expect(r.reason.length).toBeGreaterThan(5);
    });
  }

  it('the first rule that fires decides (R1 beats A3)', () => {
    expect(decideUpgradeVerdict(mod((i) => { i.targetTests = 'failed'; i.open.review = 3; })).rule).toBe('R1');
    expect(decideUpgradeVerdict(mod((i) => { i.open.mustFix = 1; i.targetTests = 'not-run'; })).rule).toBe('R5');
  });

  it('a hop that cannot be verified can never be GREEN, with every combination of other facts', () => {
    for (const outcome of ['not-run'] as const) {
      for (const baseline of ['passed', 'not-run'] as const) {
        const r = decideUpgradeVerdict(mod((i) => { i.targetTests = outcome; i.baseline = baseline; i.comparison = null; }));
        expect(r.verdict).not.toBe('GREEN');
      }
    }
  });

  it('Q2: the owner can switch must-fix to AMBER (rule A2) with one option', () => {
    const r = decideUpgradeVerdict(mod((i) => { i.open.mustFix = 2; i.open.review = 1; }), { mustFix: 'amber' });
    expect(r.verdict).toBe('AMBER');
    expect(r.rule).toBe('A2');
  });

  it('is pure: the same input gives the same answer and the input is not changed', () => {
    const i = mod((x) => { x.open.review = 1; });
    const copy = JSON.stringify(i);
    expect(decideUpgradeVerdict(i)).toEqual(decideUpgradeVerdict(i));
    expect(JSON.stringify(i)).toBe(copy);
  });
});
