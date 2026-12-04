# Risk Classification

**Module:** `src/reporting/intelligence-report.ts`

## Separation of Concerns

Nexus strictly separates:
- **Severity** (`UnifiedSeverity`): Impact magnitude if triggered (`critical`, `high`, `medium`, `low`, `informational`, `unknown`)
- **Likelihood** (`'high' | 'medium' | 'low' | 'unknown'`): Probability of hitting the incompatibility at runtime
- **Confidence** (`Confidence`): Static/dynamic signal precision
- **Blast Radius** (`'repo-wide' | 'service-wide' | 'module-local' | 'dev-only'`): Scope of affected code/runtime
- **Remediation Effort** (`'low' | 'medium' | 'high'`): Engineering effort required

## `RiskClassification` Interface

```ts
export interface RiskClassification {
  overallRisk: 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational' | 'Unknown';
  severity: UnifiedSeverity;
  likelihood: 'high' | 'medium' | 'low' | 'unknown';
  confidence: Confidence;
  impact: string;
  blastRadius: 'repo-wide' | 'service-wide' | 'module-local' | 'dev-only';
  remediationEffort: 'low' | 'medium' | 'high';
  rationale: string;
}
```

## Certainty Levels (`CertaintyLevel`)

- `confirmed-incompatibility`: Verified breaking API/engine constraint
- `probable-incompatibility`: Strong static or dependency signal
- `potential-concern`: Heuristic or version-range ambiguity
- `informational`: Non-breaking guidance
- `unknown`: Insufficient evidence (never treated as passed)
