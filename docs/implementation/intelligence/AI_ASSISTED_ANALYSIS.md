# AI-Assisted Analysis Layer

**Modules:** `src/intelligence/migration-intelligence.ts` (`explainFindingSafely`), `src/ai/copilot.ts`

## Guardrails

- **Never Mandatory:** `explainFindingSafely()` returns `mode: 'deterministic-fallback'` whenever `allowExternalAi` is `false` or `provider.available` is `false`.
- **Suggestion Labeling:** All responses carry `suggestionOnly: true` and never override deterministic AST/KB rules.
- **Secret & Prompt Safety:** Inputs and outputs are sanitized through `sanitizeUntrustedInput()` and `redactSecrets()`.
