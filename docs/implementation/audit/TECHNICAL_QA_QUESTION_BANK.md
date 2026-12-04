# Technical Q&A Question Bank

- **Why AST instead of regex?** Binding-aware `ts-morph` AST (`src/detect/`, `src/ast/intelligence.ts`, `src/recipes/*`) avoids rewriting shadowed local variables (`const u = { isArray: ... }`), verified in `test/e2e-lifecycle-recipes.test.ts`.
- **How are false positives avoided?** Rules classify confidence (`SAFE`, `REVIEW`, `UNPROVEN`); ambiguous or shadowed sites stay `REVIEW` and are never auto-rewritten (`src/core/recipe.ts`).
- **How are comments and formatting preserved?** `applyEdits()` applies targeted range replacements and `verifyOutsideRanges()` confirms bytes outside edited AST spans are unchanged (`src/core/edit.ts`).
- **How does rollback work?** `writeAtomic()`, `beginJournal()`/`finishJournal()`, and `saveWriteRollback()` (`src/core/runner.ts`, `src/enterprise/rollback.ts`) preserve pre-edit snapshots.
- **How are baseline failures distinguished from regressions?** `compareMigrationBehavior()` (`src/e2e/regression-comparator.ts`) compares source vs target snapshots and labels shared failures `pre-existing-failure`.
- **How does Nexus protect against malicious repos?** `validateSafeRepoPath()`, `validateArchiveEntryPath()`, `scanRepositoryBounded()` (`src/security/repo-guard.ts`), and `buildHardenedDockerArgs()` (`src/runtime/isolated-runner.ts`) block symlinks, traversal, `docker.sock`, and `--privileged`.
- **What are its limitations?** Static analysis cannot prove dynamic `eval()` or bracket-access calls (`UNPROVEN`), and live multi-version execution requires target Node binaries or Docker.
