/**
 * WS8.8 Centralized Migration Status Model.
 *
 * Enforces:
 *  - SUCCESS requires zero critical unresolved findings, zero unevaluated/failed
 *    mandatory checks, and zero behavior diff regressions.
 *  - 'not-run' is NEVER treated as 'passed'.
 *  - A high readiness score never overrides a blocker.
 */

export type MigrationLifecycleStatus =
  | 'ASSESSED'
  | 'PLANNED'
  | 'EXECUTING'
  | 'VALIDATING'
  | 'ROLLED_BACK'
  | 'SUCCESS'
  | 'PARTIAL'
  | 'BLOCKED';

export type CheckOutcome = 'passed' | 'failed' | 'not-run' | 'not-applicable';

export interface MandatoryCheckRecord {
  name: string;
  status: CheckOutcome;
}

export interface MigrationStatusEvaluation {
  status: 'SUCCESS' | 'PARTIAL' | 'BLOCKED';
  reasons: string[];
  failedOrMissingChecks: string[];
}

export function evaluateMigrationStatus(input: {
  criticalUnresolved: number;
  nonCriticalOpen: number;
  mandatoryChecks: MandatoryCheckRecord[];
  behaviorDiffRegression?: boolean;
}): MigrationStatusEvaluation {
  const reasons: string[] = [];
  const failedOrMissingChecks = input.mandatoryChecks
    .filter((c) => c.status === 'failed' || c.status === 'not-run')
    .map((c) => `${c.name}:${c.status}`);

  if (input.criticalUnresolved > 0) {
    reasons.push(`${input.criticalUnresolved} critical finding(s) unresolved.`);
  }
  if (failedOrMissingChecks.length > 0) {
    reasons.push(`Mandatory check(s) not passed: ${failedOrMissingChecks.join(', ')}.`);
  }
  if (input.behaviorDiffRegression) {
    reasons.push('Behavior baseline diff detected regressions.');
  }

  if (reasons.length > 0) {
    return { status: 'BLOCKED', reasons, failedOrMissingChecks };
  }

  if (input.nonCriticalOpen > 0) {
    return {
      status: 'PARTIAL',
      reasons: [`${input.nonCriticalOpen} non-critical item(s) remain open.`],
      failedOrMissingChecks: [],
    };
  }

  return {
    status: 'SUCCESS',
    reasons: ['All mandatory checks passed with zero open critical findings and zero behavior regressions.'],
    failedOrMissingChecks: [],
  };
}
