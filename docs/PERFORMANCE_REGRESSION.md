# Performance & Memory Regression Detection

Implemented in `src/runtime/regression.ts` (`compareRuntimeBaselines`) and exposed via `nexus runtime-compare`.

## Classification
- Distinguishes `ok`, `noise`, `regression`, and `inconclusive` (refuses to declare pass or regression when `sampleCount < minSampleCount`).
- Discloses OS/architecture environment mismatches automatically.
