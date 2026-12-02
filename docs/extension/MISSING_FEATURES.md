# Missing & Synchronized Extension Features

| Capability | Pre-Audit Status | Post-Update Status |
|---|---|---|
| `nexus.recommend` (Phase 4 recommendations) | Registered in `extension.js` only (missing from `package.json`) | Declared in `package.json` + `withProgress` + cancellation |
| `nexus.validate` (`nexus validate`) | Missing (`runTestsNode24` only opened terminal) | Registered & declared in `package.json` |
| `nexus.enterpriseAnalyze` (Deps/API/Kafka) | Missing | Registered & declared in `package.json` |
| Rollback manifest creation in `applySafe` | Broken (no manifest generated) | Generates `.nexus-enterprise/rollback-vscode-*.json` + QuickPick in `nexus.rollback` |
| CLI Cancellation (`CancellationToken`) | Missing | Supported in `lib/cli-runner.js` (`runNexus`) |
| Step 11 fix count (`this.rootDir`) | Broken (`this.root` was `undefined`) | Fixed (`this.rootDir`) |
