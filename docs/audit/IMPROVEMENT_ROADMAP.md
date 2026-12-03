# Improvement Roadmap

## Phase A — Immediate Security & Reliability Hardening (P0, 1–2 Weeks)
- Bind `orgId` + `jti` into HMAC tokens (`governance.ts`) and enforce tenant isolation + `assertDirWithinAllowedRoots` + ID validation across all `server.ts` routes.
- Enforce `isInsideReal` in `correction-loop.ts`, `rollback.ts`, `validate.ts`, and `runner.ts`.
- Require `vscode.workspace.isTrusted` in `cli-runner.js`, add `gitLockArgs`/`gitChildEnv` to `git-pr.ts`, and add `redactSecrets` + HTTPS/SSRF checks to `AiProvider.complete()`.
- Switch `write-journal.ts` (`open.json`) and `plugins/manager.ts` to `writeOutputAtomic`.

## Phase B — Execution Lifecycle Unification & Rollback Parity (P1, 2–3 Weeks)
- Add exclusive `wx` file locking to `audit.ts`, `write-journal.ts`, `job-queue.ts`, `worker-pool.ts`, and `campaigns.ts`.
- Ensure `runRecipes()`, `applyPlan()`, `runFix()`, and `Upgrade` create `RollbackManifest` snapshots + `write-journal` entries.
- Harden `scriptEnv` (`HOME`/`USERPROFILE` isolation) and Docker container flags in `validate.ts`, and route `PluginExtensionHost` through `sandbox-runner.ts` with `trust.ts` signature verification.

## Phase C — Architecture Consolidation & Documentation Sync (P2–P3, 3–4 Weeks)
- Expose `AutonomousMigrationOrchestrator` as a CLI command, unify the 9 overlapping planners/orchestrators, and load `project-config.ts` consistently across `scan`/`detect`/`run`/`report`.
- Eliminate `fix-history` duplication in `vscode-extension/extension.js`, split `upgrade/engine.ts` and `api/server.ts`, and update `docs/SPEC.md` and `README.md` to match verified counts.
