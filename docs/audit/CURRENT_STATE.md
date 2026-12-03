# Current Repository State

- **Branch / Commit:** `main` at `1f7317c2d3a73cdf1a426f21e4a65b058812560e` (`enbd-nexus@1.2.0`), message `feat(enterprise): complete Phases 2-4 migration engine, VS Code extension 1.2.0, and dashboard cwd support` (2026-12-02 23:34 +0530).
- **Working tree:** not clean. Nine source files have uncommitted edits (`src/ai/correction-loop.ts`, `src/ai/provider.ts`, `src/api/server.ts`, `src/control-plane/campaigns.ts`, `src/control-plane/git-pr.ts`, `src/control-plane/governance.ts`, `src/core/egress.ts`, `src/core/write-journal.ts`, `src/enterprise/rollback.ts`). Those edits are local only. They do not close the findings in `TOP_30_IMPROVEMENTS.md`: `orgId` is still optional, `jti` is issued and never checked, campaign ids are still unvalidated, and `os.tmpdir()` plus `/tmp` stay in the server allow-list.
- **Node Engine Requirement:** `>=22.12.0` (`package.json`). This audit ran on Node `v24.22.3`, darwin arm64.
- **Source Footprint:** `31` directories under `src/`. `src/upgrade/engine.ts` is 1,424 lines, `src/api/server.ts` is 1,040 lines in the working tree, `src/cli/index.ts` is 907 lines. `vscode-extension/extension.js` is 1,444 lines.

## Verified Inventory Counts

| Asset | Verified Count | Source |
|---|---|---|
| Detection rules (`ALL_RULES`) | `65` (`NX-R001`–`NX-R065`) | `src/detect/rules.ts` |
| Code recipes (`RECIPES`) | `25` | `src/recipes/index.ts` |
| Config recipes (`CONFIG_RECIPES`) | `8` | `src/recipes/config/index.ts` |
| Opt-in recipes | `3` | `src/recipes/all.ts` |
| Composite recipes | `4` | `src/recipes/catalog.ts` |
| Guided `suggest` items | `12` | `src/recipes/suggest/index.ts` |
| Top-level CLI commands | `77` (`129` total `.command()` registrations) | `src/cli/index.ts`, `src/cli/register-*.ts` |
| Knowledge Base entries | `121` | `data/knowledge-base.json` |
| Dependency compat records | `200` (`records` array) | `data/dependency-compat.json` |
| Test files | `220` `*.test.ts` files | `test/` |

## Verification Run (Read-Only)

Commands run on 2026-12-02 against the working tree, Node `v24.22.3`. `npm test` used an unsandboxed process so loopback socket tests could bind. `build` was not re-run in this pass; `typecheck` (`tsc -p tsconfig.test.json`) covers the TypeScript sources the tests import.

- `npm run typecheck`: exit `0`
- `npm run lint:hygiene`: `LINT HYGIENE PASSED (419 files checked, as-any=0/25)`
- `npm run verify:docs`: `DOCS VERIFICATION PASSED (94 Markdown files checked, 0 broken links)`. This checks relative links and `npm run` names in a fixed set of doc trees. It does not check rule, recipe, or knowledge-base counts, so `docs/SPEC.md` can stay stale and still pass.
- `npm test`: `220` files passed, `4163` passed, `33` skipped, `4196` total, `0` failed, `33.63s`.

Not run here: `npm run verify` (the full gate script), a Windows job, and GitHub Actions. The last known Actions matrix (`ubuntu-latest` and `windows-latest`, Node 22 and 24) failed before this commit. Node 22 cannot pass the real selftest, because ST-01 requires Node 24. Org tests resolve a fleet fixture outside the `nexus` checkout.
