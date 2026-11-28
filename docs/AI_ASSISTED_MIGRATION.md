# Bounded AI-Assisted Migration

Implemented in `src/intelligence/ai-advisor.ts` (`buildBoundedGuidance`) and `src/commands/mcp.ts` (`nexus mcp`).

## Mandatory Safeguards
- Deterministic recipes remain the primary migration mechanism (`src/recipes/`).
- All messages and snippets pass through `redactSecrets()` (`src/core/egress.ts`).
- Any AI-generated or heuristic candidate code is marked `validated: false` until it passes `validateTransformation()` (`src/healing/validator.ts`) and retains `requiresHumanApproval: true`.
- Works 100% offline with deterministic fallback when AI is unavailable.
