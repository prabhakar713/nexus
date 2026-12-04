# Transformation Testing

**Test Suite:** `test/e2e-lifecycle-recipes.test.ts`

## Verified Invariants

- **Dry-Run Immutability:** `runRecipes(work, recipeIds, { write: false })` leaves source files byte-identical.
- **Comment Preservation:** Header comments (`// Preserve this header comment during migration`) remain intact after rewrites.
- **Determinism:** Running `rewriteText` twice on identical input produces identical output.
- **Idempotency:** Re-running `runRecipes` or `rewriteText` on already-migrated code produces `0` edits.
- **Negative Lookalike Safety:** Locally shadowed bindings (`const u = { isArray: () => true }`, `class SlowBuffer {}`, `const Buffer = {}`, `const obj = { R_OK: 4 }`) produce `0` edits.
