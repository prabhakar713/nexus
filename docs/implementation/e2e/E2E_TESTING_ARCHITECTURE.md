# End-to-End Testing Architecture

**Modules:** `src/e2e/orchestrator.ts`, `src/e2e/runtime-discovery.ts`, `src/e2e/regression-comparator.ts`

## Orchestration Flow

```mermaid
flowchart TD
  A["discoverNodeRuntimes()"] --> B{"Source & Target Runtimes Available?"}
  B -- "No" --> C["Return environment-failure (never faked)"]
  B -- "Yes" --> D["copyToIsolatedWorkspace(fixtureDir)"]
  D --> E["Capture Baseline Behavior (Source Runtime)"]
  E --> F["scanProject + analyzeAstProject + analyzeEcosystemDependencies"]
  F --> G["buildEnterpriseMigrationReport (Pre-Migration)"]
  G --> H["runRecipes (Dry-Run Preview or Approved Write)"]
  H --> I["Capture Target Behavior (Target Runtime + HTTP /health)"]
  I --> J["compareMigrationBehavior(baseline, target)"]
  J --> K["buildEnterpriseMigrationReport (Post-Migration)"]
  K --> L["cleanupIsolatedWorkspace() + ConsolidatedE2eReport"]
```

## Design Invariants

- **Zero Mocked Runtime Success:** Real local Node.js child processes execute fixture tests and HTTP `/health` servers.
- **Strict Workspace Isolation:** Every scenario runs in a fresh `copyToIsolatedWorkspace` directory (symlinks skipped) and cleans up in `finally`.
- **Honest Outcomes:** Outcomes distinguish `'passed'`, `'failed'`, `'skipped'`, `'environment-failure'`, `'timed-out'`, and `'inconclusive'`.
