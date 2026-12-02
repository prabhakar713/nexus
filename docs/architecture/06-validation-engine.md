# 06 — Validation Engine

**Diagrams:** [09-validation-engine.mmd](diagrams/09-validation-engine.mmd) · [10-false-positive-filtering.mmd](diagrams/10-false-positive-filtering.mmd)

NEXUS does **not** have a single monolithic post-detection validation engine. Instead, validation is distributed across **four deterministic verification layers** (plus an opt-in AI validation gate), with explicit gaps where cross-file suppression is not yet implemented.

---

## 1. Validation Layers & Actual Implementation Status

| Validation Stage | Status | Implementing Module(s) | What It Actually Verifies | Outcome / Downgrade |
|---|---|---|---|---|
| **1. Lexical Binding & Shadowing Verification** | `IMPLEMENTED` | `src/core/binding.ts`, `src/recipes/bind.ts` | `declarationsOf()` filters `.d.ts` and expando bare identifiers; `resolveExpression()` (`MAX_DEPTH = 4`) checks if target is a Node module/global vs. local declaration (`{ kind: 'local' }`) or `let`/`var` alias (`reassignable-alias`) | Local shadowed symbols are **suppressed** (no false positive); `let`/`var` aliases become `UnprovenSite` |
| **2. Confidence Weakening & Unproven Accounting** | `IMPLEMENTED` | `src/core/confidence.ts`, `src/detect/index.ts` | Combines binding confidence and rule confidence via `weaker(a, b)`; `findUnproven()` flags dynamic `import()`, dynamic `require()`, computed properties, spreads | Downgrades `SAFE` → `REVIEW` or emits `UnprovenSite` (`verdict: 'INCONCLUSIVE'` if `unproven > 0` and 0 findings) |
| **3. Optional Type-Aware Verification** | `IMPLEMENTED` (opt-in) | `src/detect/type-aware.ts` (`applyTypeAwarePass()`) | Loads project `tsconfig.json` via `ts-morph` to inspect actual receiver types (`ServerResponse`, `OutgoingMessage`, etc.) | Suppresses non-Node false positives on `NX-R011`/`NX-R001`/`NX-R006`, or promotes proven `_headers` hits to `REVIEW` |
| **4. Pre-Write Codemod & Disk Verification** | `IMPLEMENTED` | `src/core/runner.ts`, `src/core/apply.ts`, `src/core/recipe.ts` | `evaluatePreconditions()` + `meetsFloor()` downgrade unsafe recipe sites; `syntaxDiagnostics()` rejects broken files; `editsOverlap()` downgrades conflicting edits to `REVIEW`; `verifyOutsideRanges()` + `verifyReparse()` validate AST after edit; `applyPlan()` checks SHA-256 + `HEAD` + `planDigest` | Rejects/rolls back (`restoreAll()`) on any mismatch; `cleanup-skipped` if recipe had downgraded sites |
| **5. Runtime Execution & Async/TLS Verification** | `IMPLEMENTED` | `src/runtime/verifier.ts`, `src/runtime/async-security.ts` | `verifyRuntimeExecution()` spawns entry under target `nodeBin` with `probe.cjs` (`monitorEventLoopDelay`, RSS, heap, `SIGTERM` graceful shutdown, optional `healthCheck`); `runAsyncAndTlsChecks()` tests `AbortController`, stream backpressure, `TLSv1.2+` | Returns `passed` / `failed` / `inconclusive` + `failureCategory` (`startup-failure`, `unhandled-rejection`, etc.) |
| **6. AI Proposal Validation** | `IMPLEMENTED` (opt-in) | `src/ai/fix-generator.ts`, `src/ai/safety.ts` | `AiFixProposalSchema.parse()` (strict Zod) + `validateTransformation(file, before, after)` | Invalid/unparseable AI proposals are rejected → `kind: 'manual-required'`, `validated: false` |
| **7. Cross-File Suppression / Re-Execution Validator** | `NOT IMPLEMENTED` | — (`PROPOSED` in [16-future-state-architecture.md](16-future-state-architecture.md)) | No separate post-detect pass resolves cross-file re-exports, barrel files, or inline suppression comments | Tracked as P3 gap in [15-architecture-gaps.md](15-architecture-gaps.md) |

---

## 2. Deterministic vs. AI Validation

- **100% Deterministic:** Layers 1–5 are completely deterministic and involve zero LLM calls.
- **Fail-Closed AI Gate:** Even when `generateIntelligentFix()` invokes an external `AiProvider`, the output **must** pass strict Zod schema validation (`AiFixProposalSchema`) and AST/syntax transformation checks (`validateTransformation()`), and still sets `requiresApproval: true` so AI fixes are never silently written to disk without explicit approval (`approveAiFixes`).
