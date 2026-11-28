/**
 * Baseline vs Target Performance & Memory Regression Detector (Prompt 13 Sections 3 & 8).
 *
 * Compares baseline and target RuntimeMetricsSnapshot objects with configurable
 * percentage thresholds, distinguishing real regressions from measurement noise,
 * environment differences, and insufficient sample sizes (`inconclusive`).
 */

import type { RuntimeMetricsSnapshot } from './verifier.js';

export interface RegressionThresholds {
  /** Max allowed startup time increase percentage (default 50%). */
  maxStartupIncreasePct?: number;
  /** Max allowed RSS memory increase percentage (default 35%). */
  maxRssIncreasePct?: number;
  /** Max allowed event-loop delay increase in ms (default 20ms). */
  maxEventLoopDelayIncreaseMs?: number;
  /** Minimum samples required before declaring regression/ok (default 2). */
  minSampleCount?: number;
}

export type MetricVerdict = 'ok' | 'noise' | 'regression' | 'inconclusive';

export interface MetricDelta {
  metric: string;
  baseline: number;
  target: number;
  deltaPct: number | null;
  verdict: MetricVerdict;
}

export interface RuntimeComparisonReport {
  schema: 1;
  overallStatus: 'passed' | 'regression' | 'inconclusive';
  environmentWarnings: string[];
  deltas: MetricDelta[];
}

function compareRatio(
  metric: string,
  base: number,
  target: number,
  maxPct: number,
  noisePct = 10,
): MetricDelta {
  if (base <= 0) {
    return { metric, baseline: base, target, deltaPct: null, verdict: target > base && target > 50 ? 'regression' : 'ok' };
  }
  const pct = Math.round(((target - base) / base) * 10000) / 100;
  const verdict: MetricVerdict =
    pct > maxPct ? 'regression'
    : pct > noisePct ? 'noise'
    : 'ok';
  return { metric, baseline: base, target, deltaPct: pct, verdict };
}

export function compareRuntimeBaselines(
  baseline: RuntimeMetricsSnapshot,
  target: RuntimeMetricsSnapshot,
  thresholds: RegressionThresholds = {},
): RuntimeComparisonReport {
  const maxStartupPct = thresholds.maxStartupIncreasePct ?? 50;
  const maxRssPct = thresholds.maxRssIncreasePct ?? 35;
  const maxLoopMs = thresholds.maxEventLoopDelayIncreaseMs ?? 20;
  const minSamples = thresholds.minSampleCount ?? 2;

  const environmentWarnings: string[] = [];
  if (baseline.platform !== target.platform || baseline.arch !== target.arch) {
    environmentWarnings.push(`Environment mismatch: baseline (${baseline.platform}/${baseline.arch}) vs target (${target.platform}/${target.arch}).`);
  }

  if (baseline.sampleCount < minSamples || target.sampleCount < minSamples) {
    return {
      schema: 1,
      overallStatus: 'inconclusive',
      environmentWarnings: [
        ...environmentWarnings,
        `Insufficient sample size (baseline=${baseline.sampleCount}, target=${target.sampleCount}, required>=${minSamples}).`,
      ],
      deltas: [],
    };
  }

  const deltas: MetricDelta[] = [
    compareRatio('startupMs', baseline.startupMs, target.startupMs, maxStartupPct),
    compareRatio('rssMb', baseline.rssMb, target.rssMb, maxRssPct),
    compareRatio('heapUsedMb', baseline.heapUsedMb, target.heapUsedMb, maxRssPct),
    {
      metric: 'eventLoopDelayMs',
      baseline: baseline.eventLoopDelayMs,
      target: target.eventLoopDelayMs,
      deltaPct: null,
      verdict: target.eventLoopDelayMs - baseline.eventLoopDelayMs > maxLoopMs ? 'regression' : 'ok',
    },
    {
      metric: 'errorCount',
      baseline: baseline.errorCount,
      target: target.errorCount,
      deltaPct: null,
      verdict: target.errorCount > baseline.errorCount ? 'regression' : 'ok',
    },
  ];

  const hasRegression = deltas.some((d) => d.verdict === 'regression');
  return {
    schema: 1,
    overallStatus: hasRegression ? 'regression' : 'passed',
    environmentWarnings,
    deltas,
  };
}
