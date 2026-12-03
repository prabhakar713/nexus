# Explainability Engine

**Module:** `src/reporting/intelligence-report.ts`

## Purpose

Every `UnifiedFinding` includes a structured 7-part `FindingExplanation` object so engineers, reviewers, and automated tools can trace exactly what was found and how to resolve and verify it.

## `FindingExplanation` Contract

```ts
export interface FindingExplanation {
  whatDetected: string;
  whereDetected: string;
  whyItMatters: string;
  potentialImpact: string;
  recommendedSolution: string;
  autoFixClassification: RemediationClass;
  howToVerify: string;
}
```

### Field Semantics

1. **`whatDetected`**: Concrete summary of the API, syntax, dependency, or configuration pattern found.
2. **`whereDetected`**: Exact file and line location (`<file>:<line>`).
3. **`whyItMatters`**: Relevance to the `sourceMajor -> targetMajor` Node.js upgrade.
4. **`potentialImpact`**: Failure mode if left unaddressed (e.g., `TypeError`, removed module, ABI mismatch).
5. **`recommendedSolution`**: Concrete remediation steps or package version target.
6. **`autoFixClassification`** (`RemediationClass`):
   - `'automatically-fixable'`
   - `'automatically-fixable-with-approval'`
   - `'developer-intervention-required'`
   - `'informational-only'`
   - `'unknown-or-insufficient-evidence'`
7. **`howToVerify`**: Verification command or runtime validation check to confirm resolution.
