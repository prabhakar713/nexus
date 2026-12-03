# Nexus Architecture Gaps & Node.js 14–24 Migration Coverage (Part 3 & Part 5)

> **Evidence Standard:** Every gap, count, and runtime claim below separates **Verified Facts** (from Nexus `src/`, `data/`, and the 10 cloned repositories), **Assumptions**, and **Recommendations**.

---

## 1. Architectural Gaps in Nexus (Verified in Source)

### Gap 1: Per-File Static Analysis Blindness (`src/detect/index.ts`, `src/core/binding.ts`)
- **Verified Fact:** Nexus's `ALL_RULES` (65 rules in `src/detect/rules.ts` & `src/detect/t38-rules.ts`) operate strictly per-file (`PER_FILE`), and `src/core/project.ts` creates `ts-morph` with `skipLoadingLibFiles: true`. Optional `--type-aware` (`src/detect/type-aware.ts`) only refines 5 rules (`NX-R001`, `NX-R003`, `NX-R006`, `NX-R011`, `NX-R012`).
- **Impact:** Cross-file helper wrappers (e.g., `lib/crypto-helper.js` wrapping `crypto.createCipher` or `url.parse`), re-exports, and `tsconfig.json` path aliases are missed or classified `UNPROVEN`/`REVIEW`.
- **Benchmark Contrast:** `knip` builds a full `ModuleGraph` (`packages/knip/src/graph/build.ts`) with `oxc-resolver`; `codemod` provides `WorkspaceScope(AccurateAnalyzer)`; `openrewrite` provides 2-pass `ScanningRecipe<T>` to accumulate cross-file facts before editing.

### Gap 2: Heavy `ts-morph` Parsing on Syntax-Only Passes (`src/core/project.ts`)
- **Verified Fact:** `ts-morph` (`^28.0.0`) is loaded for every `detect` and `run` pass (earlier measurement showed ~446ms import overhead mitigated only for `--version` via `src/cli/index.ts` -> `src/cli/program.ts`).
- **Impact:** Large repositories (1,000+ files) pay TypeScript AST construction cost even for simple syntax/import checks that do not invoke `TypeChecker`.
- **Benchmark Contrast:** `ast-grep` (`CombinedScan`) runs a single tree-sitter DFS per file indexed by `potential_kinds()`; `knip` parses with `oxc-parser` (`parseSync`).

### Gap 3: Dependency Compatibility Database Coverage (`data/dependency-compat.json`)
- **Verified Fact:** `data/dependency-compat.json` (`schemaVersion: "1.0.0"`, `checkedOn: "2026-11-28"`) contains **200** package records:
  - `node24Support`: `ok: 91`, **`unknown: 102`**, `not-supported: 2`, `partial: 2`, `not-applicable: 2`, `broken: 1`.
  - `evidenceLevel`: `verified-from-vendor: 85`, `verified-from-registry-metadata: 90`, `unknown: 24`, **`verified-empirical: 1`**.
- **Impact:** Over half of the curated DB is `unknown` for Node 24, and any package outside the 200-record DB becomes `unknown-package` (`UNPROVEN`).
- **Benchmark Contrast:** `renovate` (`NpmDatasource`) and `npm-check-updates` (`fetchPartialPackument`) evaluate `engines.node`, deprecation status, release age, and peer constraints across the full npm registry.

### Gap 4: Transitive Lockfile & `findWhyPaths` Asymmetry (`src/core/dep-graph.ts`, `src/core/lockfile.ts`)
- **Verified Fact:** `src/core/lockfile.ts` reads npm v1–v3, Yarn v1/Berry, and pnpm lockfiles, but `lockfileVersion: 1` and `yarn.lock` return `partial: true` (`V1_MISSING = ['engines', 'hasInstallScript', 'peer', 'direct-vs-transitive']`). Furthermore, `findWhyPaths()` in `src/core/dep-graph.ts` only traverses `package-lock.json` (not `yarn.lock` or `pnpm-lock.yaml`).
- **Benchmark Contrast:** `renovate` parses `yarn.lock` via `@yarnpkg/parsers` + `@yarnpkg/core` and `pnpm-lock.yaml` via `yaml` + `@pnpm/parse-overrides`.

### Gap 5: Hardcoded Target Major (`src/core/target.ts`, `src/kb/index.ts`, `src/baseline/compare.ts`)
- **Verified Fact:** `TARGET_MAJOR = 24` (`src/core/target.ts`) and `SUPPORTED_TARGET_MAJOR = 24` (`src/kb/index.ts`) are hardcoded. `SUPPORTED_SOURCE_MAJORS = [14..23]`.
- **Impact:** Teams migrating `14 -> 18` or `18 -> 20` or `24 -> 26` cannot use `nexus` with an arbitrary `--to` target (except intermediate hops inside a `-> 24` `upgrade` plan).

### Gap 6: Detect-Only Rules Without Automated Recipes (`src/kb/`, `src/detect/`, `src/recipes/`)
- **Verified Fact:** `data/knowledge-base.json` has **121** entries, of which **45** have no `detectRuleIds`. `ALL_RULES` has **65** rules, while `RECIPES` has **25** core code recipes (+ 8 `CONFIG_RECIPES`, + 15 opt-in code, + 5 opt-in config). High-frequency breaking APIs like `NX-R001` (`crypto.createCipher`), `NX-R002` (`tls.createSecurePair`), `NX-R008` (`util.log`), and `NX-R014` (`fs.rmdir` recursive) have detection but no default auto-fix recipe.
- **Benchmark Contrast:** `nodejs/userland-migrations` ships **40** `@ast-grep/napi` recipes, including a 9-recipe `v22-to-v24` meta-recipe covering `util-log-to-console-log`, `tls-create-secure-pair-to-tls-socket`, `fs-truncate-fd-deprecation`, `fs-access-mode-constants`, `http-outgoingmessage-headers`, `dirent-path-to-parent-path`, `http2-priority-signaling`, `timers-deprecations`, and `util-is`.

### Gap 7: Validation & Runtime Verification Defaults (`src/healing/validation-pipeline.ts`, `src/runtime/verifier.ts`)
- **Verified Fact:** `runValidationPipeline()` defaults `executeScripts: false` (skipping `typecheck`, `lint`, `tests`, `build`) and skips `runtime` unless `runtimeEntry` is supplied. `verifyRuntimeExecution()` probes a single entry file + optional `healthCheck` + `SIGTERM`, and does not auto-generate multi-route HTTP/worker smoke tests or bisect failing recipes like `ncu --doctor`.

### Gap 8: Version & Hygiene Drift (`package.json` vs `package-lock.json`)
- **Verified Fact:** `package.json` declares `"version": "1.2.0"`, whereas `package-lock.json` top-level `"version"` is `"0.2.4"`.

---

## 2. Node.js `14 -> 16 -> 18 -> 20 -> 22 -> 24` Coverage Analysis (Part 5)

### Documented Compatibility Issues vs. Experimentally Verified Failures

| Transition Hop | Key Breaking Changes & Deprecated APIs | Nexus KB / Detect / Recipe Coverage (Verified) | Upstream `userland-migrations` Coverage | Documented vs. Experimentally Verified |
|---|---|---|---|---|
| **14 -> 16** | `process.mainModule` deprecated (DEP0138), `sys` module, `util._extend` (DEP0060), `fs.rmdir({ recursive })` deprecated (DEP0147 -> `fs.rm`), `Buffer()`/`new Buffer()` (DEP0005), `createRequireFromPath` (DEP0130), `process.binding` | KB: 4 (v14) + 8 (v16). Detect: `NX-R061..R064`, `NX-R013`, `NX-R014`, `NX-R021`, `NX-R060`. Recipes: `process-mainmodule`, `sys-to-util`, `buffer-ctor-literal`, `create-require-from-path`. | Standalone recipes: `process-main-module`, `rmdir`, `create-require-from-path`, `util-extend-to-object-assign`, `slow-buffer-to-buffer-alloc-unsafe-slow`. No meta-recipe. | **Documented** in KB (citing nodejs.org); **Not run in CI** (CI runs Node 22/24/26). `t38` tested `16.20.2` offline for select rules. |
| **16 -> 18** | OpenSSL 3 default (`ERR_OSSL_EVP_UNSUPPORTED`, MD4/BF-CBC removed, `--openssl-legacy-provider`), `dns.lookup` / `net.connect` IPv4-first default (`verbatim`), global `fetch`, `util.types.isNativeError` | KB: 6 (v17) + 11 (v18). Detect: `NX-R033`, `NX-R035`, `NX-R042`, `NX-R045`, `NX-R046`, 11 v18 rules, OpenSSL/CLI config rules. Recipe: `dns-lookup-numeric-family`. | Standalone recipes: `dns-lookup-options-coercion`, `axios-to-whatwg-fetch`, `crypto-createcipheriv-migration`, `types-is-native-error`. No meta-recipe. | **Partially verified**: `t38-rules.ts` documents offline `18.20.8` experiments (`NX-R049`, `NX-R055`, `NX-R059`); `probe-replay` compares Node 16 vs 24 when `.tools/` binary exists. |
| **18 -> 20** | `url.parse()` DEP0169 / `node:url` legacy behavior, `crypto.generateKeyPair('rsa-pss', { hash })` -> `hashAlgorithm` (DEP0154), `http.Server.requestTimeout` default (300s), ESM loader hooks (`--import`), `util.is*` removals queued | KB: 9 (v19) + 11 (v20). Detect: 5 (v19) + 2 (v20: `NX-R024`, `NX-R037`). Recipe: `rsa-pss-options`. | Standalone recipes: `crypto-rsa-pss-update`, `node-url-to-whatwg-url`, `import-assertions-to-attributes`. No meta-recipe. | **Documented** in KB; `t35` executes differential Node test for `rsa-pss-options` (verified failing with old `hash` on Node 26). |
| **20 -> 22** | `import ... assert {}` removed -> `with {}`, `crypto.createCipher` / `createDecipher` removed (OpenSSL 3 / Node 22+), `util.isArray`/`isBoolean`/etc. deprecated -> removed in 23/24, `require(esm)` experimental/enabled, `fs.constants` / `fs.F_OK` deprecation | KB: 4 (v21) + 12 (v22). Detect: 1 (v21) + 7 (v22). Recipes: 8 (v22, incl. 4 framework recipes). | `import-assertions-to-attributes`, `mocha-to-node-test-runner` (targets 22/24). | **Experimentally verified in CI** on Node `22` (`t38-rules.ts` `22.23.5` + GitHub Actions `ubuntu-latest, 22` & `windows-latest, 22`). |
| **22 -> 24** | `tls.createSecurePair` removed (`false` on Node 24+), `util.isError`/`util.isRegExp`/etc. removed, `url.parse` DEP0169 runtime warning/migration, `OutgoingMessage.prototype._headers` removed (DEP0066), `fs.truncate(fd)` removed (DEP0081), `fs.F_OK`/`R_OK` (DEP0176), `Dirent.prototype.path` -> `parentPath` (DEP0178), `http2` priority signaling (DEP0194), `util.log` (DEP0059), `new` required on `http`/`zlib`/`repl` classes | KB: 8 (v23) + 16 (v24). Detect: 6 (v23) + 17 (v24). Recipes: 3 (v23) + 8 (v24, incl. `express-5`), 7/8 `CONFIG_RECIPES` at `appliesTo: 24`. | **`v22-to-v24` meta-recipe** (9 recipes): `dirent-path-to-parent-path`, `fs-access-mode-constants`, `fs-truncate-fd-deprecation`, `http-outgoingmessage-headers`, `http2-priority-signaling`, `timers-deprecations`, `tls-create-secure-pair-to-tls-socket`, `util-is`, `util-log-to-console-log`. | **Experimentally verified in CI** on Node `24` (`ubuntu-latest, 24`, `probe-replay.test.ts`, `phase16-pilot-program.test.ts` Profile E `util.isError`, `t38-rules.ts` `24.22.3`). |

### Key Empirical Findings
1. **Only Node 22, 24, and 26 are continuously verified in CI** (`.github/workflows/ci.yml`). Node 14–20 breaking-change claims in Nexus rest on `data/knowledge-base.json` (117 `verified` doc citations, 4 `second-hand`) plus offline tests recorded in `src/detect/t38-rules.ts`.
2. **Dependency empirical verification is the biggest blind spot:** `data/dependency-compat.json` has only **1** `verified-empirical` package and **3** `empiricalTests`. Most ecosystem breakage during `14 -> 24` upgrades comes from native addons (`node-gyp` / N-API / OpenSSL 3) and transitive packages, not just Node stdlib deprecations.
3. **Transform gap on `v22-to-v24`:** `nodejs/userland-migrations` has automated codemods for `util.log`, `tls.createSecurePair`, `Dirent.path`, and `http2` priority signaling that Nexus currently only detects or leaves to manual review.
