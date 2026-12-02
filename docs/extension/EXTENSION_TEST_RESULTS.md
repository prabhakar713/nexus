# Extension Test & Packaging Results

**Test Suite:** `test/vscode-extension.test.ts`
**VS Code Engine:** `^1.85.0`

## Verified Scenarios

- Extension activation (`activate`), `nexus.detect` diagnostics, TreeView 11-step rendering, Hover KB cards, `Cmd+.` Quick Fixes, `nexus.askAgent`.
- `nexus.testGen`, `nexus.openReport` (`full-report.html`), `nexus.previewDryRun`, `nexus.plan`.
- Security: untrusted workspace `dist/cli/index.js` ignored (`resolveCliPath`); broken/wrong-arch Node binaries skipped (`resolveNodeBin`).
- Version & command parity: `vscode-extension/package.json` (`1.2.0`) matches `package.json` (`1.2.0`); `nexus.recommend`, `nexus.validate`, `nexus.enterpriseAnalyze`, `nexus.applySafe`, and `nexus.rollback` declared and registered.
- Cancellation: `runNexus` rejects immediately when `CancellationToken.isCancellationRequested` is `true`.
- End-to-end `applySafe` -> `.nexus-enterprise/rollback-*.json` manifest creation -> `nexus.rollback` file restoration.
