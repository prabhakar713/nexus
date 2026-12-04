# 15-Stage Validation Pipeline (`VALIDATION_PIPELINE.md`)

```mermaid
sequenceDiagram
  participant Orchestrator as runIsolatedValidationPipeline()
  participant Env as copyToIsolatedWorkspace()
  participant Src as Source Runtime (14..22)
  participant Tgt as Target Runtime (24)
  participant Smoke as verifyRuntimeExecution()

  Orchestrator->>Env: 1-3. snapshot, baseline-inspect, env-prepare
  Orchestrator->>Src: 4-9. optional baseline install/build/test/integration
  Orchestrator->>Tgt: 4-9. target install/build/test/integration + native probes
  Orchestrator->>Smoke: 10-13. runtime-smoke, startup, health-check, regression
  Orchestrator->>Env: 14-15. result-collect + cleanupIsolatedWorkspace()
```

A migration is never marked `passed` if any required stage was skipped, failed, timed out, or hit an environment failure.
