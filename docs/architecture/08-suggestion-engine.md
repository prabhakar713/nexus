# 08 — Suggestion Engine

**Diagrams:** [14-suggestion-engine.mmd](diagrams/14-suggestion-engine.mmd) · [15-rule-vs-ai-suggestion.mmd](diagrams/15-rule-vs-ai-suggestion.mmd)

## Who Generates Recommendations?
NEXUS uses **deterministic rule/template-based suggestions by default**, with **optional, strictly gated AI fallback** only when explicitly configured:
1. **`nexus suggest` (`IMPLEMENTED` in `src/commands/suggest.ts` & `src/recipes/suggest/`):**
   - Runs the 12 deterministic `SUGGESTIONS` analysers (`CodeSuggestion` / `ConfigSuggestion`).
   - Emits `ProposalReport` items (`id = <recipe>:<file>:<line>`, fixed `note`, `fileSha256`, optional `--diff`), never calling any LLM.
   - `--accept <site-id>` applies exactly one proposal after verifying clean git tree, `expectSha256`, `verifyOutsideRanges`, and `verifyReparse`.
2. **`generateIntelligentFix()` (`IMPLEMENTED` in `src/ai/fix-generator.ts`):**
   - **Step 1 (Deterministic First):** Checks `resolveRecipes(issue.preferredRecipeIds)`. If matched, returns `kind: 'deterministic-auto'` (`tokensUsed: 0`).
   - **Step 2 (Opt-In AI Fallback):** Only if no deterministic recipe applies AND `provider.available === true` (default `createAiProvider({ kind: 'none' })` has `available: false`), calls `provider.complete()`, validates output with `AiFixProposalSchema` (Zod) + `validateTransformation()`, and forces `requiresApproval: true`.
3. **`askMigrationCopilot()` (`IMPLEMENTED` in `src/ai/copilot.ts`):** Defaults to `mode: 'deterministic-evidence'` unless an `AiProvider` is configured.
