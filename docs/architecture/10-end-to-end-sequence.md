# 10 — End-to-End Sequence

**Diagram:** [16-end-to-end-sequence.mmd](diagrams/16-end-to-end-sequence.mmd)

Full execution sequence across actual NEXUS components:
1. **Initiation:** Developer runs `nexus analyze`, `nexus run`, `nexus suggest`, or `nexus report` (`src/cli/index.ts`), or triggers a command from VS Code (`vscode-extension/extension.js`).
2. **Scan & Detection:** `scanProject()` (`src/scanner/index.ts`) + `detectInDir()` (`src/detect/index.ts`) discover files (`src/core/files.ts`), parse via `ts-morph`, resolve bindings (`src/core/binding.ts`), and compute `DetectReport` (`findings`, `unproven`, `coverage`, `verdict`).
3. **Transformation & Validation:** `runRecipes()` (`src/core/runner.ts`) enforces clean-git (`src/core/git.ts`), applies `SAFE` edits, verifies ranges & reparse (`verifyOutsideRanges`, `verifyReparse`), and optionally runs `validateTransformation()` / `runValidationPipeline()` (`src/healing/`).
4. **Suggestions & Comparison:** `suggest()` (`src/commands/suggest.ts`) produces `REVIEW` proposals with `fileSha256`; `compareEvidence()` (`src/baseline/compare.ts`) and `renderCompareHtml()` (`src/core/html-report.ts`) compare behavioral baselines and report registers.
5. **Egress & Reporting:** `src/core/egress.ts` filters secrets, and `renderFullHtml()` / JSON / SARIF writes evidence outside the repository.
