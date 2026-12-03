# Enterprise Governance Architecture

**Module:** `src/enterprise/compliance-governance.ts`
**CLI Command:** `nexus governance-check <projectDir>`

## Evaluation Pipeline

```mermaid
flowchart LR
  R["EnterpriseMigrationReport"] --> P["resolveEffectivePolicies()"]
  P --> E["evaluateGovernanceCompliance()"]
  W["PolicyException[] (Time-Bound Waivers)"] --> E
  E --> V["GovernanceViolation[] + CiComplianceOutcome"]
  E --> A["GovernanceAuditLog.append()"]
```
