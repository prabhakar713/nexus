# 06 — Validation Engine

**Diagrams:** [09-validation-engine.mmd](diagrams/09-validation-engine.mmd) · [10-false-positive-filtering.mmd](diagrams/10-false-positive-filtering.mmd)

## Actual Validation Architecture
NEXUS separates validation into three distinct layers:
1. **Detection-Time False-Positive Filtering (`IMPLEMENTED` in `src/core/binding.ts`, `src/detect/type-aware.ts`):** Local variable shadowing, ambiguous receivers, and dynamic arguments are downgraded to `REVIEW` or recorded as `UnprovenSite` (`UNPROVEN`) inline during AST traversal. *Gap: there is no separate post-detect re-verification stage on `Finding` objects (`NOT IMPLEMENTED`).*
2. **Transformation Safety Validator (`IMPLEMENTED` in `src/healing/validator.ts` & `src/core/runner.ts`):**
   - `verifyOutsideRanges` + `verifyReparse` (`src/core/runner.ts`) verify every edit byte-for-byte before atomic disk write.
   - `validateTransformation(filePath, beforeText, afterText)` (`src/healing/validator.ts`) checks `ts-morph` syntactic diagnostics and `collectExportedNames()` symbol preservation, auto-restoring `beforeText` (`restored: true`) on any error.
3. **8-Stage Post-Migration Pipeline (`IMPLEMENTED` in `src/healing/validation-pipeline.ts`):** `runValidationPipeline()` runs `syntax`, `typecheck`, `dependencies`, `framework`, `lint`, `tests`, `build`, and `runtime` checks plus `evaluateQualityGates()`.
