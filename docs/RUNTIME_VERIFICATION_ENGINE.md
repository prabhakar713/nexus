# Runtime Verification Engine

Implemented in `src/runtime/verifier.ts` and exposed via `nexus runtime-verify <entryFile>`.

## Capabilities
- Spawns target scripts/apps in a token-stripped environment (`scriptEnv()` from `src/commands/validate.ts`).
- Enforces configurable execution timeouts and `SIGTERM` graceful shutdown checks.
- Classifies failures (`startup-failure`, `unhandled-rejection`, `uncaught-exception`, `module-resolution-failure`, `shutdown-failure`, `timeout`, `health-check-failed`) and redacts stderr secrets (`redactSecrets()`).
