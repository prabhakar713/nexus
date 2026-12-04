# Validation Engine Architecture (`VALIDATION_ENGINE_ARCHITECTURE.md`)

[src/runtime/validation-orchestrator.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/runtime/validation-orchestrator.ts) and [src/runtime/isolated-runner.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/runtime/isolated-runner.ts) extend Nexus's validation stack (`verifier.ts`, `regression.ts`, `validation-pipeline.ts`, `enterprise/rollback.ts`) with a 15-stage isolated container/host pipeline across Node.js `14, 16, 18, 20, 22, 24`.

```mermaid
flowchart TD
  CLI["CLI (nexus runtime-validate) / SDK"] --> Pipe["runIsolatedValidationPipeline()"]
  Pipe --> Copy["copyToIsolatedWorkspace() (symlink-safe)"]
  Copy --> Runner["runInIsolatedRuntime() (hardened Docker / scriptEnv)"]
  Runner --> Stages["15 Stages + Native Probes + verifyRuntimeExecution()"]
  Stages --> Cmp["Baseline vs Target Comparison"]
  Cmp --> RB["createRollbackManifest() (on failure)"]
```
