# Reporting Architecture

**Primary Module:** `src/reporting/intelligence-report.ts`
**CLI Integration:** `src/cli/register-intelligence.ts` (`nexus intelligence-report`)
**SDK Exports:** `src/sdk/index.ts`

## Pipeline Flow

```mermaid
flowchart LR
  A["analyzeCompatibilityV2"] --> D["Unify & Deduplicate Findings"]
  B["analyzeEcosystemDependencies"] --> D
  C["ValidationPipelineV2Report (optional)"] --> D
  D --> E["7-Part Explainability Engine"]
  D --> F["Risk Classification"]
  E --> G["scoreMigrationReadiness (8 factors)"]
  F --> G
  G --> H["evaluateCiPolicyGates"]
  H --> I["EnterpriseMigrationReport"]
  I --> J["renderEnterpriseReport (json | md | html | csv | sarif)"]
```

## Multi-Audience Views

`EnterpriseMigrationReport` provides structured sections for different stakeholders:
- `executiveSummary`: Readiness score, completeness %, validation status, key blockers, and next steps.
- `engineeringReport`: Counts by severity and certainty plus `manualRemediationSteps`.
- `fileLevelReport`: Per-file findings with line, ruleId, explanation, suggested fix, and recipe IDs.
- `dependencyReport`: Full package compatibility matrix from `EcosystemDependencyReport['packages']`.
- `migrationExecutionReport`: Recipe coverage and validation execution summary.
- `policyResult`: Deterministic CI policy gate outcomes (`passed`, `exitCode`, `gates`).
