# 3. CLI Execution Lifecycle (Three Divergent Paths)

```mermaid
flowchart TD
  DEV["Developer"] --> CLI["src/cli/index.ts (77 top-level commands)"]
  CLI -->|"Path A: scan/detect/run/apply/report"| PA["Direct Core Path (no project-config, no validation, no RollbackManifest)"]
  CLI -->|"Path B: nexus upgrade"| PB["Upgrade Orchestrator (src/upgrade/engine.ts, 8 stages via UpgradePorts)"]
  CLI -->|"Path C: Programmatic / API / Autonomous"| PC["AutonomousMigrationOrchestrator & createMigrationEngine()"]

  PA --> RUN["runRecipes() / applyPlan() -> writeChanged() -> write-journal"]
  PB --> PORTS["planFromMajor -> detectInDir -> runRecipes -> applyPlan -> validateProject -> report"]
  PC --> FULL["loadProjectConfigAsync -> buildMigrationExecutionPlan -> beginTransaction -> orchestrateMigration -> runValidationPipeline -> commit/rollback"]
```
