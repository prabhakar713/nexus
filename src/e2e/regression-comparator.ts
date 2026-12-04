/**
 * Baseline vs Target Runtime Regression Comparison Engine (Task 9 Phase 6).
 *
 * Compares build, unit tests, integration tests, startup, HTTP health,
 * module loading, runtime exceptions, unhandled rejections, exit status,
 * graceful shutdown, and performance metrics.
 */

import { compareRuntimeBaselines, type RuntimeComparisonReport } from '../runtime/regression.js';
import type { RuntimeMetricsSnapshot } from '../runtime/verifier.js';

export type RegressionOutcomeClass =
  | 'pre-existing-failure'
  | 'migration-regression'
  | 'resolved-existing-issue'
  | 'no-regression-detected'
  | 'inconclusive'
  | 'environment-related-failure';

export interface BehaviorDimensionSnapshot {
  status: 'passed' | 'failed' | 'skipped' | 'environment-failure' | 'not-run';
  exitCode?: number | null;
  detail?: string;
}

export interface RuntimeBehaviorSnapshot {
  major: number;
  build: BehaviorDimensionSnapshot;
  unitTests: BehaviorDimensionSnapshot;
  integrationTests: BehaviorDimensionSnapshot;
  startup: BehaviorDimensionSnapshot;
  httpEndpoint: BehaviorDimensionSnapshot;
  moduleLoading: BehaviorDimensionSnapshot;
  runtimeExceptions: number;
  unhandledRejections: number;
  gracefulShutdown: BehaviorDimensionSnapshot;
  metrics?: RuntimeMetricsSnapshot;
}

export interface DimensionComparison {
  dimension: string;
  baselineStatus: BehaviorDimensionSnapshot['status'];
  targetStatus: BehaviorDimensionSnapshot['status'];
  classification: RegressionOutcomeClass;
  detail: string;
}

export interface MigrationRegressionComparison {
  schema: 1;
  overallClassification: RegressionOutcomeClass;
  behavioralEquivalenceClaimed: boolean;
  equivalenceCaveat: string;
  dimensions: DimensionComparison[];
  performanceReport?: RuntimeComparisonReport;
}

function classifyPair(
  dimension: string,
  base: BehaviorDimensionSnapshot,
  target: BehaviorDimensionSnapshot,
): DimensionComparison {
  if (base.status === 'environment-failure' || target.status === 'environment-failure') {
    return {
      dimension,
      baselineStatus: base.status,
      targetStatus: target.status,
      classification: 'environment-related-failure',
      detail: target.detail ?? base.detail ?? 'Runtime environment unavailable or failed to launch',
    };
  }
  if (base.status === 'not-run' || base.status === 'skipped' || target.status === 'not-run' || target.status === 'skipped') {
    return {
      dimension,
      baselineStatus: base.status,
      targetStatus: target.status,
      classification: 'inconclusive',
      detail: 'Check was not run or skipped on baseline or target runtime',
    };
  }
  if (base.status === 'failed' && target.status === 'failed') {
    return {
      dimension,
      baselineStatus: base.status,
      targetStatus: target.status,
      classification: 'pre-existing-failure',
      detail: 'Failed on both baseline and target runtimes; not attributed to migration',
    };
  }
  if (base.status === 'passed' && target.status === 'failed') {
    return {
      dimension,
      baselineStatus: base.status,
      targetStatus: target.status,
      classification: 'migration-regression',
      detail: target.detail ?? 'Passed on baseline runtime but failed on target runtime',
    };
  }
  if (base.status === 'failed' && target.status === 'passed') {
    return {
      dimension,
      baselineStatus: base.status,
      targetStatus: target.status,
      classification: 'resolved-existing-issue',
      detail: 'Failed on baseline runtime and now passes on target runtime',
    };
  }
  return {
    dimension,
    baselineStatus: base.status,
    targetStatus: target.status,
    classification: 'no-regression-detected',
    detail: 'Passed on both baseline and target runtimes',
  };
}

export function compareMigrationBehavior(
  baseline: RuntimeBehaviorSnapshot,
  target: RuntimeBehaviorSnapshot,
): MigrationRegressionComparison {
  const dimensions: DimensionComparison[] = [
    classifyPair('build', baseline.build, target.build),
    classifyPair('unitTests', baseline.unitTests, target.unitTests),
    classifyPair('integrationTests', baseline.integrationTests, target.integrationTests),
    classifyPair('startup', baseline.startup, target.startup),
    classifyPair('httpEndpoint', baseline.httpEndpoint, target.httpEndpoint),
    classifyPair('moduleLoading', baseline.moduleLoading, target.moduleLoading),
    classifyPair('gracefulShutdown', baseline.gracefulShutdown, target.gracefulShutdown),
  ];

  // Runtime exceptions & unhandled rejections check
  if (target.runtimeExceptions > baseline.runtimeExceptions || target.unhandledRejections > baseline.unhandledRejections) {
    dimensions.push({
      dimension: 'runtimeErrors',
      baselineStatus: baseline.runtimeExceptions + baseline.unhandledRejections === 0 ? 'passed' : 'failed',
      targetStatus: 'failed',
      classification: 'migration-regression',
      detail: `Target increased runtime errors (exceptions ${baseline.runtimeExceptions}->${target.runtimeExceptions}, rejections ${baseline.unhandledRejections}->${target.unhandledRejections})`,
    });
  }

  let performanceReport: RuntimeComparisonReport | undefined;
  if (baseline.metrics && target.metrics) {
    performanceReport = compareRuntimeBaselines(baseline.metrics, target.metrics);
    if (performanceReport.overallStatus === 'regression') {
      dimensions.push({
        dimension: 'performance',
        baselineStatus: 'passed',
        targetStatus: 'failed',
        classification: 'migration-regression',
        detail: 'Target runtime exceeded performance or memory regression threshold',
      });
    }
  }

  const hasRegression = dimensions.some((d) => d.classification === 'migration-regression');
  const hasEnvFailure = dimensions.some((d) => d.classification === 'environment-related-failure');
  const hasPreExisting = dimensions.some((d) => d.classification === 'pre-existing-failure');
  const hasResolved = dimensions.some((d) => d.classification === 'resolved-existing-issue');
  const ranCount = dimensions.filter((d) => d.classification !== 'inconclusive').length;

  let overallClassification: RegressionOutcomeClass = 'no-regression-detected';
  if (hasRegression) overallClassification = 'migration-regression';
  else if (hasEnvFailure) overallClassification = 'environment-related-failure';
  else if (ranCount === 0) overallClassification = 'inconclusive';
  else if (hasPreExisting && !dimensions.some((d) => d.classification === 'no-regression-detected')) {
    overallClassification = 'pre-existing-failure';
  } else if (hasResolved && !hasPreExisting) {
    overallClassification = 'resolved-existing-issue';
  }

  const fullCoverage =
    baseline.unitTests.status === 'passed' &&
    target.unitTests.status === 'passed' &&
    baseline.startup.status === 'passed' &&
    target.startup.status === 'passed' &&
    baseline.httpEndpoint.status !== 'not-run' &&
    baseline.integrationTests.status !== 'not-run';

  return {
    schema: 1,
    overallClassification,
    behavioralEquivalenceClaimed: fullCoverage && overallClassification === 'no-regression-detected',
    equivalenceCaveat: fullCoverage
      ? 'Verified across build/unit/integration/startup/HTTP checks.'
      : 'Partial verification only; behavioral equivalence is NOT claimed when integration or HTTP checks were not executed.',
    dimensions,
    performanceReport,
  };
}
