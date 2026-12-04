# Transformation Security

**Modules:** `src/core/runner.ts`, `src/core/safe-write.ts`, `src/enterprise/rollback.ts`, `src/sdk/index.ts`

## Safeguards

- **Pure, Deterministic Recipes:** `lintRecipeSource()` in `src/sdk/index.ts` rejects `node:fs`, `node:http`/`https`/`net`, `child_process`, `Math.random()`, `Date.now()`, and `eval`/`new Function`.
- **Dry-Run Default & Approval:** `runRecipes(dir, ids, { write: false })` performs non-mutating previews; writes require explicit `write: true`.
- **Atomic Writes & Journaling:** `writeAtomic`, `beginJournal`, `finishJournal`, and `saveWriteRollback` prevent partial writes and enable deterministic rollback.
- **Pre/Postconditions & Reparse Verification:** `verifyReparse` and `verifyOutsideRanges` confirm syntax validity and ensure edits never touch outside intended AST ranges.
