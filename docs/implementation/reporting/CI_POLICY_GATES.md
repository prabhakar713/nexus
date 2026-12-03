# CI Policy Gates

**Function:** `evaluateCiPolicyGates(findings, deps, scoring, policy?)`
**Module:** `src/reporting/intelligence-report.ts`

## Overview

CI Policy Gates convert migration readiness and finding risk into deterministic pass/fail decisions with exit code `0` (passed) or `1` (failed).

## Policy Configuration (`CiPolicyConfig`)

```ts
export interface CiPolicyConfig {
  maxCriticalFindings?: number;
  maxHighRiskDeps?: number;
  requireValidationPass?: boolean;
  minCompletenessPct?: number;
  requireApprovalForAutoHighRisk?: boolean;
}
```

## Result Contract (`CiPolicyGateResult`)

```ts
export interface CiPolicyGateResult {
  passed: boolean;
  exitCode: 0 | 1;
  gates: Array<{ name: string; passed: boolean; detail: string }>;
}
```

## Gate Behavior

- When `maxCriticalFindings` is exceeded (e.g., `0` and critical findings exist), the gate fails and `exitCode` is `1`.
- When `requireValidationPass` is `true` and `scoring.validationStatus !== 'passed'`, the gate fails and `exitCode` is `1`.
- When `minCompletenessPct` is configured and `scoring.analysisCompletenessPct` is below threshold, the gate fails.
- All secret values in exported reports are redacted via `redactSecrets` from `src/core/egress.ts`.
