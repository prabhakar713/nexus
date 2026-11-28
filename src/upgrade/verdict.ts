/**
 * The verdict of an upgrade run (T53 part a, UX design 01 section 4 and 05 section 2). PURE: the same finished run always gives the same
 * verdict. Rules are checked in this order and the first that fires decides:
 *   R1 RED    tests failed on the target Node, or passed on the old Node and now fail
 *   R2 RED    tests already fail on the old Node and nobody accepted it
 *   R3 RED    a dependency does not allow the target Node (not accepted), has a blocker verdict, or a native module will not install
 *   R4 RED    the run stopped before reaching Node 24 (refusal, red gate, rollback)
 *   R5 RED    a must-fix finding is still open  (owner question Q2, decided with the STRICTER option; the design's A2 made it AMBER.
 *             `mustFix: 'amber'` restores rule A2, a one-line switch for the owner)
 *   A1 AMBER  tests were not run on Node 24
 *   A2 AMBER  a must-fix finding is still open (only with `mustFix: 'amber'`)
 *   A3 AMBER  REVIEW or UNPROVEN sites, other findings, replace/upgrade dependency verdicts or runtime declarations still naming an old Node
 *   A4 AMBER  a baseline failure or dependency was accepted by a person, the baseline or an intermediate hop was not run, or dependencies are not proven (lockfile v1 or none)
 *   A5 AMBER  detect was incomplete (skipped files, zero files, INCONCLUSIVE) or a certificate needs attention
 *   (none)    GREEN
 * GREEN means NEXUS found nothing it can prove wrong. It is not approval to deploy.
 */
export type TestOutcome = 'passed' | 'failed' | 'not-run';
export type Comparison = 'same' | 'newly-failing' | 'newly-passing' | 'not-comparable';

export interface VerdictInput {
  /** Every hop up to Node 24 is verified or applied. False when the run stopped, is partial or was only planned. */
  reachedTarget: boolean;
  rolledBack: boolean;
  baseline: TestOutcome;
  baselineFailureAccepted: boolean;
  /** The verify result on the last hop (Node 24) or on the hop that failed. */
  targetTests: TestOutcome;
  comparison: Comparison | null;
  /** A hop before the last one could not be verified (no provider, no --execute). */
  intermediateNotRun: boolean;
  deps: {
    /** engines of a dependency exclude the hop target and no person accepted it. */
    engineBlocked: number;
    /** database verdict `blocker`, not accepted. */
    blockers: number;
    /** install failed on the new Node and the install log shows a native build failure. */
    nativeFailed: boolean;
    /** npm ci refused because package.json and the lockfile disagree. */
    lockfileMismatch?: boolean;
    /** database verdict `replace` or `upgrade`. */
    replaceOrUpgrade: number;
    /** dependencies a person accepted with --accept-dep. */
    accepted: number;
    /** lockfile version 1 or no lockfile: engines are unknown, nothing is proven. */
    notProven: boolean;
  };
  open: { mustFix: number; review: number; unproven: number; finding: number; dependency: number; runtime: number; cert: number };
  detect: { verdict: 'CLEAN' | 'FINDINGS' | 'INCONCLUSIVE'; complete: boolean; filesScanned: number };
  /** Node majors for the wording of the reason. */
  fromNode: number | null;
  targetNode: number;
}

export interface VerdictOptions { mustFix?: 'red' | 'amber' }
export type VerdictColour = 'GREEN' | 'AMBER' | 'RED';
export interface VerdictResult { verdict: VerdictColour; rule: string | null; reason: string }

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

export function decideUpgradeVerdict(i: VerdictInput, o: VerdictOptions = {}): VerdictResult {
  const mustFixRed = (o.mustFix ?? 'red') === 'red';
  const red = (rule: string, reason: string): VerdictResult => ({ verdict: 'RED', rule, reason });
  const amber = (rule: string, reason: string): VerdictResult => ({ verdict: 'AMBER', rule, reason });

  // A failed install is a dependency problem (R3) and not a test result: it is labelled first.
  // A lockfile mismatch is named as itself. A native-module failure is named only when the install log shows one.
  if (i.deps.lockfileMismatch && i.targetTests === 'failed') return red('R3', 'npm ci refused because the lockfile does not match package.json.');
  if (i.deps.nativeFailed && i.targetTests === 'failed') return red('R3', 'A native module could not be installed on the target Node.');
  if (i.targetTests === 'failed' || i.comparison === 'newly-failing') {
    return red('R1', i.comparison === 'newly-failing' && i.fromNode !== null
      ? `Tests passed on Node ${i.fromNode} and fail on Node ${i.targetNode}.`
      : `Tests failed on Node ${i.targetNode}.`);
  }
  if (i.baseline === 'failed' && !i.baselineFailureAccepted) return red('R2', `Tests already fail on Node ${i.fromNode ?? 'the old version'}.`);
  if (i.deps.engineBlocked > 0 || i.deps.blockers > 0 || i.deps.nativeFailed) {
    const n = i.deps.engineBlocked + i.deps.blockers;
    return red('R3', i.deps.nativeFailed && n === 0 ? 'A native module could not be installed on the target Node.' : `${plural(n, 'dependency', 'dependencies')} block${n === 1 ? 's' : ''} Node ${i.targetNode}.`);
  }
  if (!i.reachedTarget || i.rolledBack) return red('R4', i.rolledBack ? 'A write failed its check and every file was restored.' : `The run stopped before reaching Node ${i.targetNode}.`);
  if (mustFixRed && i.open.mustFix > 0) return red('R5', `${plural(i.open.mustFix, 'must-fix finding')} still open on Node ${i.targetNode}.`);

  if (i.targetTests !== 'passed') return amber('A1', `Tests were not run on Node ${i.targetNode}.`);
  const others = i.open.review + i.open.unproven + i.open.finding + i.open.dependency + i.open.runtime;
  if (!mustFixRed && i.open.mustFix > 0) {
    return amber('A2', `${plural(i.open.mustFix, 'must-fix item')} and ${plural(others, 'other item')} need a person.`);
  }
  if (others > 0) {
    const parts: string[] = [];
    if (i.open.review > 0) parts.push(plural(i.open.review, 'review site'));
    if (i.open.unproven > 0) parts.push(plural(i.open.unproven, 'unproven site'));
    if (i.open.finding > 0) parts.push(plural(i.open.finding, 'finding'));
    if (i.open.dependency > 0) parts.push(plural(i.open.dependency, 'dependency verdict'));
    if (i.open.runtime > 0) parts.push('runtime declarations');
    return amber('A3', `${plural(others, 'item')} need${others === 1 ? 's' : ''} a person (${parts.join(', ')}).`);
  }
  if (i.baselineFailureAccepted || i.deps.accepted > 0 || i.baseline === 'not-run' || i.intermediateNotRun || i.deps.notProven) {
    const why: string[] = [];
    if (i.baselineFailureAccepted) why.push('a baseline failure was accepted');
    if (i.deps.accepted > 0) why.push('a dependency was accepted');
    if (i.baseline === 'not-run') why.push('the baseline was not run');
    if (i.intermediateNotRun) why.push('an intermediate hop was not run');
    if (i.deps.notProven) why.push('dependencies are not proven');
    return amber('A4', `${why.join(', ').replace(/^./, (c) => c.toUpperCase())}.`);
  }
  if (!i.detect.complete || i.detect.verdict === 'INCONCLUSIVE' || i.detect.filesScanned === 0 || i.open.cert > 0) {
    return amber('A5', i.open.cert > 0 ? 'A certificate needs attention.' : 'NEXUS could not rule every problem out (detect was incomplete).');
  }
  return { verdict: 'GREEN', rule: null, reason: 'No rule fired: every gate is green and nothing needs a person.' };
}
