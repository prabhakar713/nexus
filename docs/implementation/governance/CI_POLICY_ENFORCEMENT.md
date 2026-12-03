# CI Policy Enforcement

**Module:** `src/enterprise/compliance-governance.ts`
**CLI Command:** `nexus governance-check <projectDir> --from 18 --to 24 --min-node 22 --json`

## Pipeline Outcomes (`CiComplianceOutcome`)

- `'Pass'` (`exitCode: 0`)
- `'Pass with warnings'` (`exitCode: 0`)
- `'Blocked by policy'` (`exitCode: 1`)
- `'Failed validation'` (`exitCode: 1`)
- `'Evaluation error'` (`exitCode: 1`)
