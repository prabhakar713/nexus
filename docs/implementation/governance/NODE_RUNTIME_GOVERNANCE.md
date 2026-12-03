# Node.js Runtime Governance

**Module:** `src/enterprise/compliance-governance.ts`

## Configurable Runtime Standards

`GovernancePolicyConditions` supports:
- `minimumNodeMajor` (e.g., `22`)
- `preferredTargetMajor` (e.g., `24`)
- `approvedNodeMajors` / `disallowedNodeMajors` (e.g., `[14, 16]`)
- `approvedMigrationPaths` (e.g., `['16->22', '18->24', '22->24']`)

Violations emit `GOV-RUNTIME-MIN`, `GOV-RUNTIME-DISALLOWED`, and `GOV-RUNTIME-PATH` with remediation steps.
