# Self-Healing Transformation & Auto-Repair Engine

Implemented in `src/healing/validator.ts`, `src/healing/failure-classifier.ts`, and `src/healing/auto-repair.ts`.

## Guarantees
1. **Post-Transform Validation (`validateTransformation`):** Re-parses transformed code with `ts-morph` (`src/core/project.ts`), checks syntax diagnostics, and verifies exported top-level symbol preservation. If any check fails, the original text is restored automatically (`restored: true`).
2. **Failure Classification (`classifyFailure`):** Maps errors to structured categories (`recipe-conflict`, `peer-conflict`, `lockfile-inconsistency`, `typecheck-failure`, `parsing-failure`, `test-failure`, `environment-issue`, etc.) and writes sanitized regression fixtures via `captureRegressionFixture()`.
3. **Bounded Auto-Repair (`attemptSafeRepair`):** Applies only deterministic repairs (`process-assert-no-binding`, `duplicate-semicolon`) and rejects any candidate that fails `validateTransformation()`.
