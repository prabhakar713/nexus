# VS Code Extension Release Readiness

**Extension:** `nexus-migration-vscode@1.2.0`
**Core Dependency:** `enbd-nexus@1.2.0` (bundled into `vscode-extension/bundled/`)

## Readiness Checklist

- Version synchronized between `package.json` (`1.2.0`) and `vscode-extension/package.json` (`1.2.0`).
- `npm run package:vscode` enforces version parity and bundles `dist/` + `data/` cleanly.
- All 6 critical bugs resolved; `applySafe` + `rollback` verified end-to-end.
- `CancellationToken` + `withProgress` wired for long-running CLI invocations.
- Untrusted workspace CLI execution blocked; no secrets logged.
- `verify:docs` and `lint:hygiene` pass with zero errors.
- **Note:** Public VS Code Marketplace publishing and git push remain gated on explicit user approval.
