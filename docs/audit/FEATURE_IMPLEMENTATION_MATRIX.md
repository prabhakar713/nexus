# Feature Implementation Matrix (21 Capabilities)

| # | Capability | Classification | Primary Evidence |
|---|---|---|---|
| 1 | Project scanning | `IMPLEMENTED AND VERIFIED` | `src/scanner/index.ts`, `test/scanner*.test.ts` |
| 2 | AST analysis | `IMPLEMENTED AND VERIFIED` | `src/core/ast-transforms.ts`, `src/core/binding.ts`, `src/core/ast-pool.ts` |
| 3 | TS TypeChecker | `PARTIALLY IMPLEMENTED` | `src/detect/type-aware.ts` (filters `NX-R001`/`NX-R006` at L44 but AST loop L60–92 only handles `NX-R011`/`NX-R003`/`NX-R012`; root `tsconfig.json` only) |
| 4 | Detection rules | `IMPLEMENTED AND VERIFIED` | `src/detect/rules.ts` (`65` rules), `test/detect*.test.ts` |
| 5 | Compat DB | `IMPLEMENTED AND VERIFIED` | `data/knowledge-base.json` (`121` entries), `data/dependency-compat.json` (`200` records). Unit tests cover the loader. The database is a snapshot, not a live registry. |
| 6 | Migration recipes | `IMPLEMENTED AND VERIFIED` | `src/recipes/` (`25` code + `8` config + `3` opt-in + `4` composite + `12` suggest) |
| 7 | Dependency analysis | `IMPLEMENTED AND VERIFIED` | `src/deps/`, `src/core/lockfile.ts`, `src/leap/` |
| 8 | Confidence scoring | `IMPLEMENTED AND VERIFIED` | `src/core/confidence.ts` (`SAFE`/`REVIEW`/`UNPROVEN`, `CLEAN`/`FINDINGS`/`INCONCLUSIVE`) |
| 9 | Migration planning | `IMPLEMENTED AND VERIFIED` | `src/commands/project-plan.ts`, `src/intelligence/migration-planner.ts` |
| 10 | Dry-run execution | `IMPLEMENTED AND VERIFIED` | `src/core/runner.ts`, `src/core/preview.ts` |
| 11 | Safe file writes | `IMPLEMENTED AND VERIFIED` | `src/core/safe-write.ts`, `src/core/write-journal.ts` |
| 12 | Rollback | `IMPLEMENTED AND VERIFIED` | `src/enterprise/rollback.ts`, `src/core/write-journal.ts` |
| 13 | Runtime validation | `IMPLEMENTED BUT INSUFFICIENTLY TESTED` | `src/commands/validate.ts`, `src/runtime/verifier.ts` (`test/validate.test.ts:114` skips Docker if unavailable; Windows VDI unverified) |
| 14 | AI agents | `IMPLEMENTED BUT INSUFFICIENTLY TESTED` | `src/ai/agents.ts`, `src/ai/provider.ts` (live HTTP LLM endpoints unverified without credentials) |
| 15 | Multi-repo orchestration | `IMPLEMENTED AND VERIFIED` | `src/org/`, `src/control-plane/`, `src/enterprise/multi-service.ts`, `src/fleet/` |
| 16 | Portfolio intelligence | `IMPLEMENTED AND VERIFIED` | `src/portfolio/`, `test/phase12-portfolio.test.ts` |
| 17 | Plugin architecture | `PARTIALLY IMPLEMENTED` | `src/plugins/sandbox-runner.ts` unused by `PluginExtensionHost` (`extension-host.ts` runs in-process and is not wired into `cli/`) |
| 18 | VS Code integration | `IMPLEMENTED BUT INSUFFICIENTLY TESTED` | `vscode-extension/extension.js` (`test/vscode-extension.test.ts` uses mocked `vscode`, no live Extension Host) |
| 19 | Browser integration | `IMPLEMENTED BUT INSUFFICIENTLY TESTED` | `browser-extension/` (`test/browser-extension.test.ts` tests `api-client.js` & manifest, not live MV3 UI) |
| 20 | CLI usability | `IMPLEMENTED AND VERIFIED` | `src/cli/index.ts`, `test/exit-codes.test.ts` |
| 21 | Reporting & observability | `IMPLEMENTED AND VERIFIED` | `src/commands/report.ts`, `src/core/html-report.ts`, `src/api/server.ts`, `src/visuals/` |

Phase 1 (control-plane hardening) does not change the classifications above. It does change three behaviours inside capabilities 12, 14, and 16: rollback ids are rejected before they become paths, AI prompts are redacted before a provider sees them, and an authenticated portfolio or watchlist call requires a token `orgId` that matches the header. See `docs/implementation/PHASE_1_IMPLEMENTATION_REPORT.md`.
