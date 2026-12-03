# Validation Governance

**Module:** `src/enterprise/compliance-governance.ts`

## Mandatory Validation Enforcement

When `conditions.requireValidationPass` is `true`, `evaluateGovernanceCompliance` checks `report.scoring.validationStatus === 'passed'`. Missing (`'not-run'`), skipped, failed, or inconclusive validation results produce `GOV-VAL-REQUIRED` with `ciOutcome: 'Failed validation'` and `exitCode: 1`.
