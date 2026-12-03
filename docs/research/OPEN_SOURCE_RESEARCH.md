# Open-Source Repository Research (Parts 1 & 2)

> **Scope & Verification:** Every dependency version, license, commit hash, file path, symbol name, CI workflow, and execution flow in this document was verified directly from shallow clones of the default branch in `/tmp/nexus-oss-research/` on `2026-12-03`. Verified facts are separated from architectural takeaways.

---

## Executive Summary Table

| # | Repository | Branch @ Commit | License | Primary Language(s) | Core AST / Parse Engine | Primary Execution Model |
|---|---|---|---|---|---|---|
| 1 | `nodejs/userland-migrations` | `main` @ `79cfa8c` | MIT | TypeScript | `@ast-grep/napi` (`0.51.3`) via Codemod JSSG | Per-recipe `transform(root)` returning `commitEdits(edits)` |
| 2 | `codemod/codemod` | `main` @ `a0ce931` | Apache-2.0 | Rust + TypeScript | `ast-grep-core` (`0.45.2`), `tree-sitter` (`0.26.13`), `oxc` (`0.99.0`), `swc_core` (`33.0`) | DAG Workflow Engine + QuickJS (`rquickjs`) sandboxed JSSG |
| 3 | `facebook/jscodeshift` | `main` @ `938bc3c` | MIT | JavaScript (CJS) | `@babel/parser` (`7.29.7`), `recast` (`0.23.11`), `ast-types` (`0.16.1`), `flow-parser` (`0.237.2`) | Multi-process worker pool (`CHUNK_SIZE = 50`) + `write-file-atomic` |
| 4 | `ast-grep/ast-grep` | `main` @ `6af5cdc` | MIT | Rust (`0.51.3`) + N-API/PyO3/WASM | `tree-sitter` (`0.27.2`) + 28 language grammars | `ignore::WalkParallel` + `CombinedScan` single-DFS rule index |
| 5 | `openrewrite/rewrite` | `main` @ `2efb23a` | Apache-2.0 (core/Java/etc.) + MSAL (8 langs) | Java 21 (`--release 8`), Kotlin, TS/Go/Py/C# RPC | `jdk.compiler` (`javac` AST), ANTLR4 (`4.13.2`), `typescript` (`^6.0.3` RPC) | Immutable LST + 2-pass `ScanningRecipe<T>` + `RecipeScheduler` |
| 6 | `renovatebot/renovate` | `main` @ `ae534ed` | AGPL-3.0-only | TypeScript (ESM) | `semver`, `@yarnpkg/core`, `yaml`, `json5`, `jsonc-weaver`, `@cdktf/hcl2json` | Extract -> Lookup (filters/age/confidence) -> Branchify -> PR/Artifacts |
| 7 | `raineorshine/npm-check-updates` | `main` @ `20edd42` | Apache-2.0 | TypeScript (ESM, Vite/Rolldown) | `semver`, `jsonc-parser`, `yaml`, `ini`, `@streamparser/json` | Streamed corgi packuments + `filterPredicate` + `--doctor` test bisection |
| 8 | `sverweij/dependency-cruiser` | `main` @ `93dff77` | MIT | JavaScript (ESM/JSDoc + `.d.ts`) | `tsc` / `@swc/core` / `acorn` (`8.19.0`) + `enhanced-resolve` (`5.27.0`) | DFS extract -> `IndexedModuleGraph` (Tarjan SCC) -> Rule validation |
| 9 | `pahen/madge` | `master` @ `456057b` | MIT | JavaScript (CJS) | `dependency-tree` (`^11.0.0`), optional `typescript` (`^5.4.4`) | `walkdir` -> adjacency-list `Tree` -> 3-color DFS cycle detection |
| 10 | `webpro-nl/knip` | `main` @ `c3edb34` | ISC | TypeScript (ESM) | `oxc-parser` (`^0.161.0`), `oxc-resolver` (`11.24.2`), `unbash` | Entry/Plugin discovery -> `ModuleGraph` -> `GraphExplorer` + `IssueFixer` |

---

## 1. `nodejs/userland-migrations`

- **Repository & License:** `main @ 79cfa8c`, **MIT** (`LICENSE`).
- **Languages & Runtime:** TypeScript with Node.js native type stripping (`erasableSyntaxOnly: true` in `tsconfig.json`), `.nvmrc` `lts/*`.
- **Dependencies (`package.json` & `package-lock.json` v3):**
  - Root `devDependencies`: `@biomejs/biome` (`2.6.8`), `@types/node` (`^26.6.6`), `typescript` (`^7.0.2`).
  - `utils/package.json` (`@nodejs/codemod-utils`): `@ast-grep/napi` (`0.51.3`), `@ast-grep/lang-bash` (`0.0.8`), `@ast-grep/lang-json` (`0.0.7`), `@codemod.com/jssg-types` (`1.6.3`), `dedent` (`1.7.2`).
  - Excluded recipe `recipes/correct-ts-specifiers`: `@codemod.com/workflow` (`^0.0.31`), `@nodejs-loaders/alias` (`^2.1.2`).
- **CI/CD (`.github/workflows/`):** `code-quality.yml` (`lint-and-types` on `ubuntu-slim`, `test` across `macos-latest`, `ubuntu-slim`, `windows-latest`), `codemod_publish.yml`, `dir-organisation.yml`, `lint-workflows.yml`, `pr.yml`, `workflow-tests.yml`.
- **Implementation & Architecture:**
  - **Config / Rules:** Each recipe in `recipes/<name>/` defines `codemod.yaml` (`schema: 1.0`, `targets.languages: [javascript, typescript]`) and `workflow.yaml` (`schema: v1`, `js-ast-grep` step pointing to `src/workflow.ts`).
  - **Entry & Flow:** `src/workflow.ts` exports `default function transform(root: SgRoot<Js>): string | null`. It queries `root.root().findAll({ rule })`, builds `Edit[]` via `node.replace(...)`, and applies `rootNode.commitEdits(edits)`.
  - **Shared AST Helpers (`utils/src/ast-grep/`):** `getNodeImportStatements` (`import-statement.ts`), `getNodeRequireCalls` (`require-call.ts`), `resolveBindingPath` (`resolve-binding-path.ts`), `update-binding.ts`, `remove-binding.ts`, `get-scope.ts`, `package-json.ts`.
  - **Testing & Error Handling:** `npx codemod jssg test -l typescript ./src/workflow.ts` against `tests/file-*`; `utils` runs `node --import=./src/codemod-jssg-context.ts --import='./src/snapshots.ts' --test --experimental-test-coverage`. `utils/src/logger.ts` buffers logs in a `Map` and flushes on `beforeExit` (`process.exitCode = 1` on error).
- **Node.js Migration Coverage (40 directories in `recipes/`):**
  - Explicit meta-recipe: `recipes/v22-to-v24` (`@nodejs/v22-to-v24`) composing **9** recipes: `dirent-path-to-parent-path` (DEP0178), `fs-access-mode-constants` (DEP0176), `fs-truncate-fd-deprecation` (DEP0081), `http-outgoingmessage-headers` (DEP0066), `http2-priority-signaling` (DEP0194), `timers-deprecations` (DEP0095/0096/0126/0127), `tls-create-secure-pair-to-tls-socket` (DEP0064), `util-is` (DEP0044/0058), `util-log-to-console-log` (DEP0059).
  - No `v14-to-v16`, `v16-to-v18`, `v18-to-v20`, or `v20-to-v22` meta-recipes exist, though 31 standalone DEP/modernization recipes exist (e.g., `create-require-from-path`, `crypto-createcipheriv-migration`, `crypto-rsa-pss-update`, `dns-lookup-options-coercion`, `node-url-to-whatwg-url`, `process-main-module`, `rmdir`, `slow-buffer-to-buffer-alloc-unsafe-slow`, `util-extend-to-object-assign`, `import-assertions-to-attributes`, `mocha-to-node-test-runner`).

---

## 2. `codemod/codemod`

- **Repository & License:** `main @ a0ce931`, **Apache-2.0** (`LICENSE`).
- **Languages & Stack:** Rust (Edition 2021, `rust-version = "1.76"`, 22 workspace crates) + TypeScript (`pnpm@10.19.0`, Node `>=24.x`) + React 19 / Tailwind v4 `report-ui`.
- **Key Dependencies (`Cargo.lock` & `pnpm-lock.yaml`):**
  - Rust: `ast-grep-core` / `config` / `dynamic` / `language` (`0.45.2`), `tree-sitter` (`0.26.13`), `oxc_parser` (`0.96.0` / `0.99.0`), `oxc` (`0.99.0`), `oxc_resolver` (`11.13.1`), `swc_core` (`33.0`), `swc_ts_fast_strip` (`27.0.1`), `ruff_python_parser` (`0.14.0`), `rquickjs` (`0.11.0`), `tokio` (`1.47.1`), `miette` (`7.6.0`), `rmcp` (`0.8.3` / `0.13.0`).
  - JS/TS: `typescript` (`5.9.3`), `@codemod.com/jssg-types` (`1.6.3`), `web-tree-sitter` (`^0.25.4`), `oxlint` (`^1.33.0`), `oxfmt` (`^0.18.0`).
- **CI/CD:** 13 workflows (`ci.yml` runs `cargo clippy`, `cargo fmt`, `cargo test`, `oxlint`, `oxfmt`, `pnpm test`, `mint validate`, plus Windows runner & JSSG tests).
- **Implementation & Architecture:**
  - **Entry Point:** `crates/cli/src/main.rs` (`Cli`, `Commands::{Workflow, Jssg, Run, Publish, Mcp, ...}`).
  - **Workflow Engine:** `crates/workflow/src/engine.rs` (`Engine::start`) executes DAGs (`crates/models/src/{workflow,node,step,trigger,strategy}.rs`) with `butterflow-state` (`MemoryStore`, `RunStore`).
  - **Sandboxed JSSG Engine:** `crates/core/src/execution.rs` (`file_walker` via `ignore::WalkBuilder`) -> `crates/core/src/jssg_runner.rs` (`run_jssg`) -> `crates/codemod-sandbox/src/sandbox/engine/selector_engine.rs` (`extract_selector_with_quickjs`, 5s timeout, 128 MiB cap) -> `execution_engine.rs` (`execute_codemod_with_quickjs` in `rquickjs` with `CuratedFsModule` / `vfs::PhysicalFS`).
  - **Semantic Providers:** `OxcSemanticProvider` (`crates/language-javascript/src/provider.rs`) with `FileScope(LightweightAnalyzer)` and `WorkspaceScope(AccurateAnalyzer)` using `oxc` + `oxc_resolver`; `RuffSemanticProvider` (`crates/language-python/src/provider.rs`) using `ty_ide`/`salsa`.
  - **Testing, Errors & Reporting:** `crates/cli/src/workflow_test.rs` (`run_case`), `thiserror` + `miette` diagnostics (`crates/cli/src/diagnostics.rs`), `ExecutionReport` (`crates/core/src/report.rs`) + local `report_server.rs` + React `report-ui`.

---

## 3. `facebook/jscodeshift`

- **Repository & License:** `main @ 938bc3c`, **MIT** (`LICENSE`).
- **Languages & Stack:** JavaScript (CommonJS, Node `>=16`, `yarn@1.22.22`).
- **Dependencies (`package.json` & `yarn.lock`):**
  - Prod: `@babel/core` (`7.29.6`), `@babel/parser` (`7.29.7`), `@babel/preset-typescript`, `@babel/preset-flow`, `@babel/register`, `flow-parser` (`0.237.2`), `recast` (`0.23.11`, `ast-types` `0.16.1`), `graceful-fs`, `neo-async` (`2.6.2`), `picomatch` (`4.0.2`), `picocolors`, `tmp`, `write-file-atomic` (`4.0.2`).
  - Dev: `jest` (`29.7.0`), `eslint` (`8.56.0`), `@changesets/cli`.
- **CI/CD:** `test.yml` (`node-version: [22.x, 24.x, 26.x]`, `yarn test` via `jest --bail`), `push.yml`, `pull_request.yml`, `cr.yml`.
- **Implementation & Architecture:**
  - **Entry & Worker Pool:** `bin/jscodeshift.js` -> `src/Runner.js` (`dirFiles` with `src/ignoreFiles.js` / `picomatch`, batches `CHUNK_SIZE = 50` across `availableCpus` child processes) -> `src/Worker.js` (`neo-async` concurrency + `write-file-atomic`).
  - **Parsing & Preserving Format:** `src/getParser.js` selects `babel`, `babylon`, `ts`, `tsx`, or `flow`; `recast.parse`/`recast.print` preserves whitespace/comments.
  - **Core & Matching:** `src/core.js` returns a `Collection` (`src/Collection.js`). `Collection.prototype.find(type, filter)` (`src/collections/Node.js`) uses `recast.visit` + `matchNode(path.value, filter)` (`src/matchNode.js`) for structural subset matching.
  - **Testing & Reporting:** `src/testUtils.js` (`applyTransform`, `runInlineTest`, `runSnapshotTest`) + `jest`; worker IPC reports `{status: 'error'|'ok'|'nochange'|'skip'}` and custom `stats()` counters aggregated by `Runner.js`.

---

## 4. `ast-grep/ast-grep`

- **Repository & License:** `main @ 6af5cdc`, **MIT** (`LICENSE`), v`0.51.3`.
- **Languages & Bindings:** Rust (Edition 2024, `rust-version = "1.90.0"`), N-API (`@ast-grep/napi`), PyO3 (`ast_grep_py`), WASM (`@ast-grep/wasm`).
- **Key Dependencies (`Cargo.lock`):**
  - `tree-sitter` (`0.27.2`) + 28 language crates in `crates/language/Cargo.toml` (including `tree-sitter-javascript` `0.25.0`, `tree-sitter-typescript` `0.23.2`, `tree-sitter-yaml` `0.7.0`, `tree-sitter-json` `0.24.8`, `tree-sitter-bash` `0.25.0`).
  - `ignore` (`0.4.35`), `globset` (`0.4.22`), `serde-saphyr` (`2.2.0`), `serde-sarif` (`0.8.0`), `similar` (`3.2.1`), `codespan-reporting` (`0.13.1`), `tower-lsp-server` (`0.23.0`), `dashmap` (`6.2.1`), `bit-set` (`0.11.0`), `thiserror` (`2.0.21`), `anyhow` (`1.0.105`).
- **CI/CD:** `coverage.yaml` (`cargo llvm-cov`, `clippy`, `fmt`, minimal feature matrix), `release.yml`, `napi.yml`, `pyo3.yml`, `pypi.yml`, `wasm.yml` (9 Rust cross-compile targets).
- **Implementation & Architecture:**
  - **Entry & Parallelism:** `crates/cli/src/main.rs` -> `lib.rs` (`Commands::{Run, Scan, Test, New, Lsp, Outline, Completions}`). `crates/cli/src/utils/worker.rs` streams `ignore::WalkParallel` items over MPSC to a printer thread; thread-local `PARSER_CACHE` avoids lock contention (`crates/core/src/tree_sitter/mod.rs`).
  - **Pattern & YAML Rule Engine:** `crates/core/src/match_tree/mod.rs` (`match_node_non_recursive`, `MatchStrictness::{Cst, Smart, Ast, Relaxed, Signature, Template}`) handles `$VAR`, `$$$VAR`, `$_`, `$$$`. `crates/config/src/combined.rs` (`CombinedScan`) indexes rules by `kind_rule_mapping` (`potential_kinds()`) to evaluate all rules in **one DFS pass** per file, respecting `ast-grep-ignore` suppressions.
  - **Transform, Testing & Reporting:** `Replacer` (`crates/core/src/replacer.rs`) supports interactive or bulk (`-U`) edits; `ast-grep test` (`crates/cli/src/verify.rs`) verifies rule test snapshots in parallel; outputs include `similar` diffs, `MatchJSON`, `codespan-reporting`, and SARIF v2.1.0 (`serde-sarif`).

---

## 5. `openrewrite/rewrite`

- **Repository & License:** `main @ 2efb23a`. **Dual-licensed per module**: **Apache-2.0** (`rewrite-core`, `rewrite-java`, `rewrite-yaml`, `rewrite-json`, `rewrite-xml`, `rewrite-kotlin`, `rewrite-groovy`, `rewrite-test`, etc.) and **Moderne Source Available License (MSAL)** on 8 modules (`rewrite-javascript`, `rewrite-python`, `rewrite-go`, `rewrite-csharp`, `rewrite-scala`, `rewrite-ruby`, `rewrite-android`, `rewrite-coldfusion`).
- **Languages & Stack:** Java 21 toolchain (`--release 8` core target, Gradle `9.9.1`), Kotlin (`2.4.20`), plus JSON-RPC polyglot workers (`rewrite-javascript/rewrite` uses `typescript: ^6.0.3`, `vscode-jsonrpc: ^8.2.1`, `diff: ^8.0.0`, `vitest: ^4.1.8`).
- **Key Dependencies:** `antlr4-runtime` (`4.13.2`), `org.openrewrite.tools:jgit`, `asm` (`9.7`), `jackson`, `caffeine`, `snakeyaml`, `io.moderne:jsonrpc`, `junit-bom:5.+`, `assertj-core:3.+`, `jimfs`.
- **Implementation & Architecture:**
  - **LST (`LosslessSemanticTree`):** `Tree` & `SourceFile` (`rewrite-core/src/main/java/org/openrewrite/SourceFile.java`) are immutable, UUID-identified trees preserving whitespace (`Space`) and `Markers`, guaranteeing `printEqualsInput()`.
  - **2-Pass `ScanningRecipe<T>` & `RecipeScheduler`:** `getInitialValue(ctx)` -> `getScanner(acc)` (cross-file read-only scan) -> `generate(acc, ctx)` -> `getVisitor(acc)` (edits), scheduled across `minCycles..maxCycles` via `RecipeScheduler.scheduleRun()` (`RecipeRunCycle`).
  - **Declarative YAML & Validation:** `YamlResourceLoader` loads `specs.openrewrite.org/v1beta/recipe`; `Validated<T>` validates recipe options pre-run; `RewriteTest` (`rewriteRun(...)`) enforces `SCANNING_MUTATION_VALIDATION` and idempotency.
  - **Dry-Run & Reporting:** In-memory `RecipeRun` emits unified diffs (`InMemoryDiffEntry` + `jgit` `VirtualInMemoryRepository`) and structured `DataTable`s (`SourcesFileResults`, `SearchResults`, `SourcesFileErrors`, `RecipeRunStats`).

---

## 6. `renovatebot/renovate`

- **Repository & License:** `main @ ae534ed`, **AGPL-3.0-only** (`package.json`, `license`).
- **Languages & Stack:** TypeScript (`7.0.2`, ESM, bundled with `tsdown: 0.23.7`), Node `^24.22.3 || ^26.13.1`, `pnpm@11.29.0`.
- **Key Dependencies (`package.json`):** `semver@7.8.6`, `@yarnpkg/core@4.9.3`, `@yarnpkg/parsers@3.1.0`, `@pnpm/parse-overrides@1001.0.4`, `yaml@2.9.1`, `json5@2.2.3`, `jsonc-weaver@0.3.1`, `@cdktf/hcl2json@0.21.0`, `zod@4.6.7`, `got@16.2.0`, `execa@10.2.1`, `simple-git@4.1.0`, `cacache@20.0.4`, `p-queue@9.3.5`, `@renovatebot/osv-offline@4.5.11`, `@opentelemetry/*`, `bunyan@1.8.15`. Dev: `vitest@4.1.12`, `nock@14.0.17`, `memfs@4.80.1`, `oxlint@1.95.0`, `knip@6.48.0`.
- **CI/CD:** `build.yml` (21 jobs: sharded Vitest across Linux/macOS/Windows on Node 24 & 26, `tsdown`, Docker, `semantic-release`), `codeql-analysis.yml`, `scorecard.yml`, `dependency-review.yml`.
- **Implementation & Architecture:**
  - **Entry & Pipeline:** `lib/renovate.ts` -> `lib/workers/global/index.ts` -> `lib/workers/repository/index.ts` (`initRepo` -> `extractDependencies` -> `updateRepo`).
  - **npm Datasource & Managers:** `NpmDatasource` (`lib/modules/datasource/npm/get.ts`) fetches packuments validated by `zod/v4` (`NpmResponse`); `lib/modules/manager/npm/extract/` parses `package.json`, `package-lock.json` (`parseLockFile`), `yarn.lock` (`@yarnpkg/parsers` + `@yarnpkg/core`), and `pnpm-lock.yaml` (`yaml` + `find-packages` + `@pnpm/parse-overrides`).
  - **Lookup, Compatibility & Confidence:** `lib/workers/repository/process/lookup/` runs `filter-checks.ts`, `timestamps.ts`, `version-compatibility.ts` (`matchVersionCompatibility`), `vulnerability.ts` (`osv-offline`), `minimum-release-age.ts`, and **Merge Confidence** (`lib/util/merge-confidence/index.ts`).
  - **Post-Update Lockfile Maintenance:** `lib/modules/manager/npm/post-update/` delegates lockfile regeneration to native `npm`/`pnpm`/`yarn` CLIs.

---

## 7. `raineorshine/npm-check-updates`

- **Repository & License:** `main @ 20edd42`, **Apache-2.0** (`package.json`, `LICENSE`).
- **Languages & Stack:** TypeScript (`^6.0.3`, ESM, Vite/Rolldown `ssr: { noExternal: true }`), Node `^22.22.2 || ^24.15.0 || >=26.0.0`.
- **Key Dependencies (`package.json` `devDependencies` bundled into `build/`):** `semver@^7.8.5`, `semver-utils@^1.1.4`, `npm-registry-fetch@^20.0.1`, `@streamparser/json@^0.0.26`, `jsonc-parser@^3.3.1`, `yaml@^2.9.1`, `ini@^7.0.0`, `commander@^15.0.0`, `lilconfig@^3.1.5`, `valibot@^1.5.0`, `p-map@^7.1.1`, `fast-glob@^3.3.3`, `vitest@^5.1.1`, `verdaccio@^6.11.4`.
- **CI/CD:** `test.yml` (Node `22/24/26` × `ubuntu/windows`), `test-bun.yml`, `test-e2e.yml` (`verdaccio`), `lint.yml`, `build.yml`.
- **Implementation & Architecture:**
  - **Entry:** `src/bin/cli.ts` (loads `.ncurc` via `lilconfig`) -> `src/index.ts` (`run` / `runUpgrades`).
  - **Streaming Packuments:** `src/package-managers/npm.ts` (`fetchPartialPackument`) streams `corgi` packuments through `@streamparser/json` and aborts HTTP once `dist-tags`, `versions`, and `time` are read.
  - **Filtering & Peer Resolution:** `src/package-managers/filters.ts` (`filterPredicate`, `satisfiesMinNodeVersion` for `engines.node`, `satisfiesCooldownPeriod` for release age) + `upgradePackageDefinitions.ts` (`checkIfInPeerViolation` up to 6 passes).
  - **Format-Preserving Writes & `--doctor`:** `applyJsonValueEdits` (`jsonc-parser`) and `updateYamlCatalogDependenciesAll` (`yaml`) preserve comments/formatting; `--doctor` (`src/lib/doctor.ts`) iteratively installs and runs `npm test` to isolate breaking upgrades.

---

## 8. `sverweij/dependency-cruiser`

- **Repository & License:** `main @ 93dff77`, **MIT** (`package.json`, `LICENSE`), v`18.9.0`.
- **Languages & Stack:** JavaScript ESM (JSDoc + `.d.ts` checked by `tsc`), Node `^22||^24||>=26`.
- **Key Dependencies (`package.json`):** `acorn` (`8.19.0`), `acorn-jsx` (`5.3.2`), `acorn-walk` (`8.3.5`), `enhanced-resolve` (`5.27.0`), `commander` (`15.1.0`), `ignore` (`7.0.16`), `json5` (`2.2.3`), `picomatch` (`4.0.7`), `safe-regex` (`2.1.1`), `semver` (`7.8.6`), `tsconfig-paths-webpack-plugin` (`4.2.0`). Dev: `typescript` (`^6.0.3`), `@swc/core` (`1.16.22`), `ajv` (`8.20.0` AOT standalone validators), `mocha` (`12.0.3`), `c8` (`12.0.0`).
- **CI/CD:** `ci.yml` (Linux Node `22/26`, Windows Node `26`: `build`, `lint`, self-dogfood `depcruise`, `c8 mocha`, `test:typescript-native`).
- **Implementation & Architecture:**
  - **Entry & Pipeline:** `bin/dependency-cruiser.mjs` -> `src/cli/index.mjs` -> `src/main/cruise.mjs` (`cruise`).
  - **Multi-Parser Extraction:** `src/extract/extract-dependencies.mjs` picks `tsc` (`typescript`), `swc` (`@swc/core`), or `acorn` (`acorn` + transpile fallback); resolves modules via `enhanced-resolve` (`src/extract/resolve/resolve.mjs`) and classifies `core`/`npm`/`local`/`type-only`.
  - **Graph, Cycles & Rules:** `IndexedModuleGraph` (`src/graph-utl/indexed-module-graph.mjs`) uses **iterative Tarjan's SCC** (`findCycleComponents` in `src/graph-utl/find-cycle-components.mjs`); `src/validate/index.mjs` evaluates `allowed`/`forbidden`/`required` rules across modules, dependencies, and folders; outputs include JSON, DOT, Mermaid, D2, HTML, CSV, Markdown, and `baseline`.

---

## 9. `pahen/madge`

- **Repository & License:** `master @ 456057b`, **MIT** (`package.json`, `LICENSE`), v`8.0.0`.
- **Languages & Stack:** JavaScript CommonJS, Node `>=18`.
- **Key Dependencies (`package.json`):** `dependency-tree` (`^11.0.0`), `walkdir` (`^0.4.1`), `ts-graphviz` (`^2.1.2`), `commander` (`^7.2.0`), `rc` (`^1.2.8`), `commondir` (`^1.0.1`). Peer: `typescript` (`^5.4.4`). Dev: `mocha` (`^9.0.1`), `should` (`^13.2.3`), `eslint`.
- **CI/CD:** `nodejs.yml` (PRs on `ubuntu-latest`, Node `18.x`/`20.x`).
- **Implementation & Architecture:**
  - **Entry & Graph:** `bin/cli.js` -> `lib/api.js` (`Madge`) -> `lib/tree.js` (`Tree` walks with `walkdir` and builds an adjacency list via `dependency-tree`).
  - **Cycle Detection & Reporting:** `lib/cyclic.js` runs 3-color recursive DFS (`unresolved`/`resolved`) to report cycles, orphans, and leaves; `lib/graph.js` renders Graphviz DOT/SVG/PNG via `ts-graphviz`.

---

## 10. `webpro-nl/knip`

- **Repository & License:** `main @ c3edb34`, **ISC** (`package.json`, `LICENSE`), `packages/knip` v`6.50.0`.
- **Languages & Stack:** TypeScript ESM (`pnpm@11.28.8`), Node `>=22.0.0`.
- **Key Dependencies (`packages/knip/package.json`):** `oxc-parser` (`^0.161.0`), `oxc-resolver` (`11.24.2`), `get-tsconfig` (`4.14.3`), `jiti` (`^2.7.0`), `picomatch` (`^4.0.7`), `smol-toml` (`^1.9.1`), `strip-json-comments` (`5.0.3`), `unbash` (`^6.0.5`), `yaml` (`^2.9.1`), `formatly` (`^0.12.3`).
- **CI/CD:** `ci.yml` (Node 24 on `ubuntu-latest`: `oxlint`, `oxfmt`, `installed-check`, `build`, `node --test`, `language-server`, `mcp-server`, `vscode-knip`, self-dogfooding).
- **Implementation & Architecture:**
  - **Entry & Architecture:** `packages/knip/src/run-cli.ts` -> `index.ts` -> `run.ts` orchestrates `ConfigurationChief`, `DependencyDeputy`, `CatalogCounselor`, and `ProjectPrincipal`.
  - **Graph & Analysis:** `src/graph/build.ts` parses files via `oxc-parser` (`parseSync`) and resolves via `oxc-resolver` (`ResolverFactory` with `tsconfig` references) + 100+ framework/tool plugins (`src/plugins/`) into `ModuleGraph` (`Map<string, FileNode>`). `src/graph/analyze.ts` + `GraphExplorer` (`src/graph-explorer/`) detect unused files, dependencies, unlisted binaries, exports, types, duplicates, and cycles (`findAllCycles` O(V+E) 3-state DFS).
  - **Fix & Reporting:** `IssueFixer.ts` (`--fix`) removes unused exports/deps; `src/reporters/` emits `json`, `markdown`, `codeclimate`, `cycles`, and SARIF v2.1.0 (`sarif.ts`).
