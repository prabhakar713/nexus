# Validation Performance (`VALIDATION_PERFORMANCE.md`)

- Skips `node_modules` and `.git` during isolated workspace copy (`copyToIsolatedWorkspace`).
- Supports `AbortSignal` cancellation, configurable `timeoutMs`, `cpus`, `memoryMb`, and `pidsLimit` per execution.
- Reuses `node:<major>-bookworm-slim` / `bullseye-slim` images and cleans up temp workspaces deterministically in `finally`.
