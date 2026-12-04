# Baseline Regression Testing

**Module:** `src/e2e/regression-comparator.ts`

## Comparison Flow

```mermaid
flowchart TD
  B["Baseline Snapshot (Source Runtime)"] --> C["compareMigrationBehavior()"]
  T["Target Snapshot (Target Runtime)"] --> C
  C --> D{"Both Failed?"}
  D -- "Yes" --> P["pre-existing-failure"]
  D -- "No" --> E{"Base Passed & Target Failed?"}
  E -- "Yes" --> M["migration-regression"]
  E -- "No" --> F{"Base Failed & Target Passed?"}
  F -- "Yes" --> R["resolved-existing-issue"]
  F -- "No" --> N["no-regression-detected"]
```

## Equivalence Guardrail

`behavioralEquivalenceClaimed` is `false` whenever integration tests or HTTP endpoint checks were not executed, preventing false equivalence claims on partial runs.
