# What has actually been run

## 28 Nov 2026, enterprise completion session (M029, M031, M032, M034, M040, M041, M042, M045, M046, M071-M076, M080-M085, T160-T176, E02)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3 (plus v16.20.2 / v14.21.3 in sandboxed `.tools`), git 2.56.1.

| Check | Result |
|---|---|
| `npm run build && npm run typecheck` | Passed (0 errors) |
| Full Vitest suite (`npx vitest run`) | `146 passed (146)` files; `3787 passed \| 33 skipped (3820)` tests |
| Pilot acceptance tests (`test/pilot-acceptance.test.ts`) | Executed `nexus upgrade --execute` in temporary copies of `ledger-batch-node16` (Node 16 baseline green, 2 edits applied) and `payments-service-node14` (Node 14 baseline green, 21 edits applied, honest `RED / R3 / NX-E409` v1 lockfile check); Node 14 vs 16 vs 24 `nexus probe` diff verified |
| New capability suites | `test/mutation-kills.test.ts`, `test/detect-precision.test.ts`, `test/m029-scan-bump-parity.test.ts`, `test/m034-pilot-hazards.test.ts`, `test/probe-replay.test.ts`, `test/sarif-guard-open.test.ts`, `test/multi-pm-workspace.test.ts`, `test/org.test.ts`, `test/sdk-deps-intel.test.ts` all passed |

Not run / skipped in this session: Windows PowerShell (`T14` stays blocked), Docker container tests (skipped when `docker` is absent: 33 skipped tests in suite), and online network calls (`npm ci` inside `scripts/verify.mjs`).

## 28 Nov 2026, security session (T36 to T45, SEC-001 to SEC-008, SEC-013, SEC-014)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3. `npm run verify` used git in temporary copies and those steps passed.

| Check | Result |
|---|---|
| `npm run verify` (`npm ci`, build with TypeScript 6.0.2, typecheck, unit tests, CLI smoke, recipe dry run and write, plan, check, apply, report tables, study, packed install, portable bundle) | VERIFY PASSED |
| Unit tests inside that run | 131 files, 3696 passed, 33 skipped |
| Hook self-tests, run by hand before the suite | `.claude/hooks/guard-bash.mjs --self-test` exit 0; `ops/claude-setup/hooks/guard-bash.mjs --self-test` exit 0 (still 22 block and 13 allow) |

Not run: Windows, Docker (no image was built), a real bank service, the LEAP registry, Claude Code the application.

## 28 Nov 2026, later session (T32 to T35)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3. `npm run verify` used git (init and commit in a temporary copy) and those steps passed. The git version was not printed.

| Check | Result |
|---|---|
| `npm run verify` (`npm ci`, build with TypeScript 6.0.2, typecheck, unit tests, CLI smoke, recipe dry run and write, plan, check, apply, report tables, study, packed install, portable bundle) | VERIFY PASSED |
| Unit tests inside that run | 130 files, 3662 passed, 33 skipped |
| The 33 skipped tests | The run did not list their names. Docker was not started |
| `require('typescript')` before the dependency change | typescript 7.0.2 exports `version` and `versionMajorMinor` only. `createSourceFile` is missing |
| `require('typescript')` after the change | typescript 6.0.2, and `createSourceFile` is a function |
| Counts read from the modules (not from a document) | 63 rules (NX-R001 to NX-R063), 18 code recipes, 8 config recipes, 12 suggest proposals, 119 knowledge-base entries, 51 native hints |

Not run in this session: Windows, Docker (no image was built), a real bank service, the LEAP registry, OpenRewrite, and any re-check of the web pages the research cites.

## 28 Nov 2026, third session (Phase 2b, tasks T26 to T31)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3, git 2.56.1 (placed on `PATH`; the system `/usr/bin/git` is the Xcode stub). Python is not installed and was not needed. The folder is not a git repository, so no diff was made and nothing was committed.

| Check | Result |
|---|---|
| `npm run verify` (`npm ci`, build, typecheck, unit tests, CLI smoke, recipe dry run and write, plan, check, apply, report tables, study, packed install, portable bundle) | VERIFY PASSED |
| Unit tests inside that run | 40 files, 729 passed, 1 skipped |
| The skipped test | The Docker integration test (`docker` is not installed on this machine) |
| `tsc -p tsconfig.test.json` (the `typecheck` step) | Clean |
| The packed package and the portable bundle | Contain `data/dependency-compat.json` and `ops/`; the bundle also contains `CLAUDE.md`. Checked by `scripts/verify.mjs` |
| Hooks in `ops/claude-setup/hooks/` | Run under Node 24 by `test/ops-kit.test.ts`: the guard self-test (22 block and 13 allow cases), exit 2 for `git push`, `curl`, `npx`, a `.env` read, bad input, exit 0 for `npm test` and `git status`; the audit hook writes sizes and never response text, and does nothing without an absolute `NEXUS_EVIDENCE_DIR` |
| The five service fixtures (`test/fixtures-services/`) | Run through detect, scan, the recipes (dry run and write in a copy, twice for idempotence) and `bump-runtime` by `test/fixtures-services.test.ts`. Finding counts: node14 16, node16 13, node18 11, node20 9, node22 13 |
| `bump-runtime` | 32 tests on synthetic projects, plus the fixtures above. Run by hand on `test/fixtures-services/service-node18`: dry run, 4 files read, 2 edits, 5 sites, 0 errors |
| `deps` with the dependency database | 76 tests, including the 35 examples of `watchlist-patterns.md`. Run by hand on a 3-package lockfile: node-sass 4.14.1 blocker, bcrypt 5.1.1 upgrade, a private package counted as unknown-package, and `--strict` exited 1 |
| Recipe count, rule count, knowledge-base count (read from the code, not typed) | 7 recipes, 48 rules, 104 knowledge-base entries, 200 dependency records, 51 native hints |

Not run in this session (do not claim otherwise): Windows PowerShell or any Windows VDI (T14 stays blocked), Docker (no image was built from a Dockerfile NEXUS edited), Claude Code itself with the kit's settings and hooks, the Claude CLI and the VS Code extension, any real bank service, the LEAP registry, OpenRewrite, the Moderne CLI, `npx codemod`, Node.js 26, and any re-check of the web pages the research cites (the knowledge-base entries and the dependency database are copied from the research as dated 2026-11-28).

## 28 Nov 2026, second session (tasks T16 to T25; earlier record, counts are from that run)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3, git 2.56.1 (placed on `PATH`; the system `/usr/bin/git` is the Xcode stub). Python is not installed on this machine and was not needed.

| Check | Result |
|---|---|
| `npm run verify` (`npm ci`, build, typecheck, unit tests, CLI smoke, plan, check and apply smoke, report tables and study smoke, packed install, portable bundle) | VERIFY PASSED |
| Unit tests inside that run | 32 files, 368 passed, 1 skipped |
| The skipped test | The Docker integration test (`docker` is not installed on this machine) |
| New CLI behaviour exercised by `scripts/verify.mjs` on a copy of `fixtures/sample-service` in a temporary git repository | `plan --project`; `run --check` exit 1 then 0; `run --plan-out`; `apply` writes 2 edits; a second `apply` is refused; `report --format jsonl` (5 rows, fixed columns); `study`; `--quiet` |
| Fixture detect counts | Unchanged: 5 findings, 2 must-fix. None of the new rules NX-R012 to NX-R015 fires on the fixture |
| Official pages read on 28 Nov 2026 for T21 | The Node.js deprecations page (DEP0005, DEP0111, DEP0147, DEP0190), the Node 16.0.0, 24 and 25 release notes. DEP0111 is documentation-only on the deprecations page; see `docs/OPEN-ITEMS.md` item 12 |
| Rollback, atomic write, plan and apply, lockfile version 1 | Run on macOS only, on synthetic repositories created by the tests |

Not run in this session (do not claim otherwise): Windows PowerShell (T14 stays blocked), Docker, Node.js 26 as the NEXUS toolchain, any real bank service repository, OpenRewrite, the Moderne CLI, `npx codemod`, a large formatting benchmark, and the confidence labels on real service code (`docs/OPEN-ITEMS.md` item 15).

## 28 Nov 2026, first session (earlier record; counts are from that run)

Environment: macOS arm64 (`darwin`), Node.js v24.22.3, git 2.56.1, OpenSSL reported as LibreSSL 3.3.6. The system `/usr/bin/git` is the Xcode command-line-tools stub and those tools are not installed, so git 2.56.1 was placed on `PATH` for the commands below. NEXUS itself was not run on Windows.

| Check | Result |
|---|---|
| `npm install` so `package-lock.json` matches `package.json` (semver added, pino removed) | Passed |
| `npm run verify` (`npm ci`, build, typecheck, unit tests, CLI smoke, packed install, portable bundle) | VERIFY PASSED |
| Unit tests inside that run | 21 files, 160 passed, 1 skipped |
| CLI smoke on `fixtures/sample-service`: info, scan, detect, plan, recipes, dry run, write | Passed |
| `plan --from 18 --to 24` has 6 majors and `upgrade.supported` true; plans from 14, 16, 20 and 22 to 24 are supported | Passed |
| Packed CLI `plan --from 18 --to 24` still reports 6 majors | Passed |
| Portable `doctor` and `detect` | Passed |
| Certificate tests | Ran (openssl was available). RSA 1024 weak, RSA 2048 and EC prime256v1 not weak |
| Docker integration test | Skipped. `docker` is not installed on this machine |

## Not run (do not claim otherwise)

- Windows PowerShell. T14 stays blocked.
- Node.js 26 as the NEXUS toolchain.
- Any real bank service repository.
- OpenRewrite, the Moderne CLI (`mod`), and `npx codemod`.
- Docker. The integration test is skipped when `docker` is absent, and it was absent here.
- A large formatting benchmark on real service code.

## Earlier record, not re-run in this session

27 Nov 2026, Linux, Node.js v22.23.5: `npm run verify` was reported VERIFY PASSED for the original base (scanner, detect, knowledge base, `nexus.util-is-array`, doctor, portable bundle). That run is not repeated here.

## 2027-01-01 — T95 code review planner (in progress)
- Starting commit: `7eea3abaf0e8d35aab86af0e790c3d1dc44d86e4`.
- `vitest run test/review-planner.test.ts`: failed before implementation (module missing), then passed: 5 tests, 1 file.
- Full verification on this feature branch: not run yet; do not mark this task complete.
- `tsc -p tsconfig.test.json --noEmit`: passed on the feature worktree.
- The unmodified baseline full verification reached unit tests and reported at least one failure in `test/undo.test.ts`; complete run outcome not yet collected.

2027-01-01 T95 follow-up: CLI red/green tests (3 failing before wiring, 3 passing after wiring); planner and CLI 8/8 passing; TypeScript test project `tsc --noEmit` passed. Existing baseline `npm run verify` failed 1 test (`undo` missing identity) because system Git identity was present; targeted rerun with isolated empty `GIT_CONFIG_SYSTEM` 6/6 passed. No system configuration or pre-existing test changed. Whole-suite rerun initiated with isolated synthetic Git configs. No verification of HLD/LLD proposed capabilities implied.
Docs check `npm run verify:docs`: passed (110 Markdown files checked; 0 broken links). `git diff --check`: passed.
First isolated whole-suite run: 4,333 passed, 42 skipped, 2 failed. Existing absolute 250 ms CLI startup limit exceeded during concurrent tests; new top-level test inventory needed README synchronization. Preserved historical README verification figures and added actual inventory count (269). Focused rerun of catalogue counts, startup/scale, planner and reviewer CLI: 13/13 passed. No test threshold or assertion changed. Full verification remains outstanding.

2027-01-01 Phase 0 initial targeted audit pass: 11 selected Vitest files, 124 passing tests under temporary synthetic global/system Git configuration with 2 workers; full results in workspace audit evidence. `npm run verify:docs` passed (111 Markdown files; 0 broken links). `git diff --check` passed. No new production code added in this audit pass. Previous full retry output unavailable; full verification remains unproven.

2027-01-01 T95 increment B: local committed PR planning. Two initial PR CLI regressions failed because command was absent. Fresh tests for divergence, pinned commit lineage, dirty workspace isolation, excluded protected/gitlink modes, invalid/missing refs, empty scope and malformed raw tree metadata passed. Initial audit-boundary test failed on raw argument retention; fixed review-specific audit args to retain command names only; refused in-repository audit output using existing output path validation. Final focused run: 3 files, 18 passed. Previous build/typecheck succeeded before the audit change; final full verification required. Docs verification passed (111 files, zero broken links); diff check passed. No remote PR, source blobs or model calls in this feature; no deployment. GitHub CLI is unauthenticated and remote PR publication requires connected authorized access. Original main remains unchanged.


2027-01-01 T95 increment B full Linux verification: `npm run verify` ended with `VERIFY PASSED`. 269 test files passed, 1 skipped; 4,341 tests passed, 42 skipped. CLI smoke, recipe dry-run/write safeguards, plan/apply/report/study, packed install and portable production-only bundle passed. Evidence: external pr-scope-full-verify.log. This milestone covers read-only metadata planning, not live PR platform integration, AI review execution or banking release certification.
