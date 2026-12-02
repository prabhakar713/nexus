# 08 — Suggestion & Remediation Engine

**Diagrams:** [14-suggestion-engine.mmd](diagrams/14-suggestion-engine.mmd) · [15-rule-vs-ai-suggestion.mmd](diagrams/15-rule-vs-ai-suggestion.mmd)

NEXUS uses a **tiered, deterministic-first remediation architecture**. Standard scan/report commands generate recommendations purely from static rules, Knowledge Base entries, and deterministic AST recipes. AI/LLM generation is **strictly opt-in** and isolated to explicit AI commands (`ai-diagnose`, `copilot`, `/api/copilot`, `runSelfCorrectionLoop()`).

---

## 1. Provenance of Suggestions

| Source | Status | Module(s) | Triggered By | Uses Source Code? | Uses LLM? | Deterministic? | Generates Code Edits? |
|---|---|---|---|---|---|---|---|
| **Static Scanner Suggestions** | `IMPLEMENTED` | `src/scanner/index.ts` | `scanProject()`, `nexus scan`, `nexus report` | Manifests/configs only | **No** | Yes | No (propose-only text) |
| **KB & Rule Explanations** | `IMPLEMENTED` | `src/kb/index.ts`, `src/commands/explain.ts` | `nexus explain <topic>`, `buildReport()` | No | **No** | Yes | No (guidance & hop tables) |
| **Deterministic AST Codemod Recipes** | `IMPLEMENTED` | `src/recipes/*`, `src/core/runner.ts`, `src/commands/fix.ts` | `nexus fix`, `nexus migrate`, `nexus apply`, `generateIntelligentFix()` (step 1) | Yes (`ts-morph` AST) | **No** | Yes | **Yes** (`TextEdit[]` + `verifyReparse()`) |
| **VS Code Inline Quick Fixes** | `IMPLEMENTED` | `vscode-extension/extension.js` | Editor `CodeActionsProvider` | Current line regex (`NX-R012`, `NX-R014`, `NX-R016`, `NX-R019`, `NX-R060`, `NX-R062`) | **No** | Yes | Yes (or invokes `nexus.applySafe` / `nexus.askAgent`) |
| **AI Fix Generator & Copilot** | `IMPLEMENTED` (opt-in) | `src/ai/{provider,fix-generator,copilot,safety,retrieval,knowledge-engine}.ts` | `nexus ai-diagnose`, `nexus copilot`, `/api/copilot`, `runSelfCorrectionLoop()` | Yes (wrapped in `wrapUntrustedSnippet()`) | **Only if `provider.available === true`** (`kind !== 'none'`) | No (AI path) / Yes (fallback) | `generateIntelligentFix()` returns `candidateCode` (`requiresApproval: true`) |

---

## 2. Exact Execution Trace: `generateIntelligentFix()` (`src/ai/fix-generator.ts`)

1. **Security Sensitivity Check:** Reads target file and evaluates `isSecuritySensitiveFile(issue.file, beforeText)` (checks auth, JWT, TLS, crypto, `rejectUnauthorized`, etc.).
2. **Deterministic-First Pass:** If `preferredRecipeIds` are provided, resolves recipes via `resolveRecipes()` and runs `rewriteText()`. If any recipe produces `edits > 0`, returns `kind: 'deterministic-auto'`, `validated: true`, `requiresApproval: securitySensitive || recipe.bankingSensitive`, `tokensUsed: 0`.
3. **Fail-Closed Check:** If `!provider.available` (the default `createAiProvider({ kind: 'none' })`) or `!beforeText`, returns `kind: 'manual-required'`, `validated: false`, `requiresApproval: true`.
4. **LLM Call & Validation:**
   - Retrieves KB/project context (`retrieveMigrationContext()`).
   - Calls `provider.complete(...)` (enforces `maxRetries`, `timeoutMs`, and `maxCostUsd`).
   - Parses response with strict `AiFixProposalSchema.parse()` (`src/ai/safety.ts`).
   - Validates transformation with `validateTransformation(issue.file, beforeText, parsed.candidateCode)`.
   - Any failure returns `kind: 'manual-required'`; valid output returns `kind: 'ai-proposed'`, `validated: true`, `requiresApproval: true`.

---

## 3. Knowledge Engine Isolation (`src/ai/knowledge-engine.ts`)

`MigrationKnowledgeEngine` stores verified KB/recipe records (`provenance: 'verified'`) separately from `aiSuggestions` (`provenance: 'ai-suggested'`). AI suggestions can never enter `records` unless promoted through `advanceKnowledgeProposal()` with `fixturePassed === true` and an explicit `approvedBy` actor (`APPROVAL` → `RELEASE`).
