# Nexus Validation Engine (Part 7)

---

## 1. Security Invariant
> **Never execute untrusted repository scripts directly on the host machine without isolation.**
> Nexus enforces `scriptEnv()` (`src/commands/validate.ts`, stripping auth/cloud tokens and pointing `HOME`/`USERPROFILE` to an empty temp dir), and supports containerized execution (`--provider docker`) for untrusted workloads.

---

## 2. 13-Stage Enterprise Validation Pipeline

Building on `src/healing/validation-pipeline.ts` (8 stages), `src/runtime/verifier.ts`, `src/baseline/`, and `src/enterprise/rollback.ts`:

| Stage | Current Nexus Module | Proposed Next-Gen Behavior |
|---|---|---|
| 1. **Original project snapshot** | `src/enterprise/rollback.ts` (`createRollbackManifest`) | Capture clean git `HEAD` + `.bak` + SHA-256 manifest outside working tree |
| 2. **Baseline validation** | `src/baseline/check.ts` (`BL-01..BL-08`), `record.ts` | Run/verify baseline tests on **source Node** (`14/16/18/20/22`) |
| 3. **Target Node.js runtime setup** | `src/upgrade/engine.ts` (`--node-bin`, `--provider`) | Provision isolated Node `14..24` via Docker image or pinned NVM/binary |
| 4. **Dependency installation** | `src/enterprise/autonomous.ts` (opt-in) | Clean `npm ci --ignore-scripts` (or sandboxed install in Docker) |
| 5. **Source transformation** | `src/core/apply.ts` (`applyPlan`) + `write-journal.ts` | Apply `SAFE` edits atomically; verify `verifyReparse` + `verifyOutsideRanges` |
| 6. **Build validation** | `src/healing/validation-pipeline.ts` (`typecheck`, `build`) | Run `tsc --noEmit` + build script when `tsconfig.json` / `build` exists |
| 7. **Unit tests** | `src/healing/validation-pipeline.ts` (`tests`) | Execute unit suite in isolated `scriptEnv()` / Docker; support `--bisect` on failure |
| 8. **Integration tests** | `src/baseline/compare.ts` + replay harness | Run integration / HTTP replay suite (`data/templates/replay-harness.mjs`) |
| 9. **Runtime smoke tests** | `src/runtime/verifier.ts` (`verifyRuntimeExecution`) | Spawn target `nodeBin` + `probe.cjs` + route health checks + `SIGTERM` shutdown |
| 10. **Native addon validation** | `src/deps/native.ts` + `smoke-load` | Verify `require()`/`import()` of every native addon under target Node + `libc` |
| 11. **Regression analysis** | `src/runtime/regression.ts` (`compareRuntimeBaselines`) | Compare `startupMs`, `rssMb`, `heapUsedMb`, `eventLoopDelayMs` against thresholds |
| 12. **Final comparison** | `src/baseline/compare.ts` (`compareEvidence`) | Diff status codes, headers, response body SHA-256, and timing ratios |
| 13. **Rollback** | `src/enterprise/rollback.ts` (`executeRollback`) | Restore exact byte-for-byte original files on gate failure or operator abort |

---

## 3. Multi-Version Matrix (`14, 16, 18, 20, 22, 24`)
- **CI / Docker Runners:** Use official `node:<major>-bookworm-slim` / `node:<major>-alpine` containers with `--network=none` during test execution (after offline/cached dependency prep) so Node `14, 16, 18, 20, 22, 24` can all be verified reproducibly without polluting the host.
