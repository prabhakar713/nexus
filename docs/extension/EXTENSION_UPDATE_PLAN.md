# Extension Update Plan (Executed)

1. **Stage 1 — Critical Bug Fixes & CLI Cancellation:**
   - Added `CancellationToken` support in `vscode-extension/lib/cli-runner.js`.
   - Fixed `this.root` -> `this.rootDir`, `CodeActionsProvider` dead branch, `NX-R014`/`NX-R022` rule drift, `nexus.jumpToLine` `try/catch`, `nexus.plan` error reason, `nexus.previewDryRun` `--from`, `nexus.applySafe` dirty-tree + rollback manifest creation, `nexus.rollback` QuickPick + error reporting, and `nexus.reviewFixes` JSON parsing.
2. **Stage 2 — Version & Core Command Synchronization:**
   - Bumped `vscode-extension/package.json` to `1.2.0` (matching `enbd-nexus@1.2.0`) and enforced parity in `scripts/package-extension.mjs`.
   - Declared and registered `nexus.recommend`, `nexus.validate`, and `nexus.enterpriseAnalyze` with `withProgress`.
3. **Stage 3 — Documentation, Tests & Packaging:**
   - Updated `vscode-extension/README.md`, expanded `test/vscode-extension.test.ts`, and created `docs/extension/*.md`.
