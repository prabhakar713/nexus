# Package Intelligence & Dependency Evaluation (Part 4)

> **Policy:** Packages are evaluated strictly against concrete Nexus engineering needs verified in `src/` and `package.json`. License compatibility (`ISC` in `enbd-nexus`) is explicitly checked: **AGPL-3.0-only** and **MSAL** packages are flagged or rejected for direct embedding.

## Nexus Current Baseline (`package.json`)
- **Production (`dependencies`):** `commander@^15.1.0`, `fast-glob@^3.3.3`, `semver@^7.7.2`, `ts-morph@^28.0.0`, `yaml@^2.9.1`, `zod@^4.6.7`.
- **Dev (`devDependencies`):** `@types/node@^22.20.7`, `tsx@^4.23.15`, `typescript@6.0.2`, `vitest@^5.1.2`.
- **License:** `ISC`.

---

## Dependency Comparison Matrix

| Package Name | Current Version (Verified) | Purpose | Repository Using It | Nexus Uses It? | Integration Complexity | Benefits | Potential Disadvantages | License | Recommendation |
|---|---|---|---|---|---|---|---|---|---|
| `oxc-parser` | `^0.161.0` | Ultra-fast Rust/N-API JS/TS/JSX/TSX AST parser | `knip` (`codemod` uses Rust `oxc_parser`) | No | Medium | 10–50x faster than `ts-morph` for syntax-only passes & CLI startup; eliminates ~446ms `ts-morph` import cost on non-type-aware runs | Native N-API binary per platform (adds platform wheel/binary surface; AST shape differs from `ts-morph`) | MIT | **Evaluate** |
| `oxc-resolver` | `11.24.2` | Rust/N-API module & `tsconfig.json` `paths`/`exports` resolver | `knip` (`codemod` uses Rust `oxc_resolver`) | No | Medium | Solves Nexus's per-file blindness by resolving cross-file ESM/CJS imports, `exports` maps, and TS aliases fast | Native N-API binary; duplicates some logic if `ts-morph` TypeChecker is already loaded | MIT | **Evaluate** |
| `@ast-grep/napi` | `0.51.3` | Tree-sitter structural pattern matching & rewriting in Node | `userland-migrations` (`ast-grep` core) | No | Medium | Enables direct consumption/porting of `@nodejs/codemod-utils` & upstream `userland-migrations` recipes; multi-language (YAML/Bash/JSON) | Native N-API dependency; lacks TypeScript `TypeChecker` semantic resolution | MIT | **Evaluate** |
| `jsonc-parser` | `^3.3.1` | Fault-tolerant JSON/JSONC parser + formatting-preserving edits | `npm-check-updates`, `openrewrite` (`rewrite-javascript`) | No | Low | Clean comment/indentation/trailing-comma preserving edits for `tsconfig.json` & `package.json` | Minor extra dependency (small pure-JS package) | MIT | **Adopt** |
| `@streamparser/json` | `^0.0.26` | Streaming JSON parser with JSONPath-like `paths` filter | `npm-check-updates` | No | Low | Allows Nexus's offline/CI DB-builder scripts to stream 50MB+ npm packuments and abort early after `dist-tags`/`versions`/`engines` | Not needed in offline CLI runtime; only useful in `scripts/` data-refresh tooling | MIT | **Evaluate** (tooling only) |
| `recast` | `^0.23.11` | Format-preserving JS/TS AST printer/parser (`ast-types`) | `jscodeshift` | No | High | Preserves formatting during arbitrary AST mutations | Nexus already uses `SiteBuilder` byte-span surgical edits on `ts-morph` CST/AST (`src/core/runner.ts`), which preserves 100% of untouched bytes | MIT | **Reject** |
| `@babel/parser` / `@babel/core` | `7.29.7` / `7.29.6` | JS/TS/Flow AST parsing and Babel transforms | `jscodeshift`, `dependency-cruiser` | No | High | Mature Babel plugin ecosystem | Heavy dependency tree; redundant with `ts-morph` / TypeScript 6.0 already in Nexus | MIT | **Reject** |
| `enhanced-resolve` | `5.27.0` | Webpack-compatible Node/TS/alias module resolution | `dependency-cruiser` | No | Medium | Pure JS (no native binaries), handles CJS/ESM/`exports`/aliases cleanly | Slower than `oxc-resolver`; heavier dependency footprint (`tapable`, `graceful-fs`) | MIT | **Evaluate** (if pure-JS resolver preferred over `oxc-resolver`) |
| `@yarnpkg/parsers` + `@yarnpkg/core` | `3.1.0` / `4.9.3` | Canonical Yarn v1 & Berry `yarn.lock` parsing | `renovate` | No | Medium | Eliminates `partial: true` limitations in `src/core/lockfile.ts` for Yarn Berry workspaces/resolutions | Large bundle footprint (`@yarnpkg/core` pulls substantial Yarn internals) | BSD-2-Clause | **Evaluate** (`@yarnpkg/parsers` only; **Reject** `@yarnpkg/core`) |
| `@pnpm/parse-overrides` | `1001.0.4` | Parses `pnpm` `overrides` & parent-package selectors | `renovate` | No | Low | Accurate `pnpm-lock.yaml` / `pnpm-workspace.yaml` override resolution | Narrow scope (`pnpm` overrides only) | MIT | **Evaluate** |
| `@renovatebot/osv-offline` | `4.5.11` | Offline OSV vulnerability database client | `renovate` | No | Medium | Rich offline vulnerability corpus | **AGPL-3.0-only** license conflict with Nexus's `ISC` license; Nexus already has `src/deps/advisories.ts` | AGPL-3.0-only | **Reject** (license + existing module) |
| `ts-graphviz` | `^2.1.2` | Programmatic Graphviz DOT generation & `dot` CLI wrapper | `madge` | No | Low | Renders PNG/SVG dependency graphs | Requires external `graphviz` binary on host; Mermaid text output needs zero external binaries | MIT | **Reject** (build Mermaid strings internally) |
| `write-file-atomic` | `^5.0.1` | Atomic temp-file + rename writes | `jscodeshift` | No | Low | Safe file writes | Nexus already implements `src/core/safe-write.ts` + `src/core/write-journal.ts` with SHA-256 verification and crash recovery | ISC | **Reject** (already built internally) |
| `similar` | `3.2.1` (Rust) | Myers/Patience line & inline diffing | `ast-grep` | No | N/A (Rust) | Clean inline diffs | Rust crate; Nexus already has deterministic diff/preview in `src/core/preview.ts` & `src/core/runner.ts` | Apache-2.0 | **Build internally** (unified diff helper if needed) |
| `unbash` | `^6.0.5` | Parses shell scripts (`package.json#scripts`) to extract binary invocations | `knip` | No | Low | Accurately detects tools used in npm scripts (`jest`, `tsx`, `webpack`, `cross-env`) for `findUnusedDirectDeps` & `NX-R052` | Small extra dependency | ISC | **Adopt** (or **Build internally** minimal parser) |
| `semver` / `yaml` / `zod` / `commander` / `fast-glob` | `^7.7.2` / `^2.9.1` / `^4.6.7` / `^15.1.0` / `^3.3.3` | Core CLI, schema, glob, YAML, semver primitives | `renovate`, `ncu`, `knip`, `dependency-cruiser` | **Yes** | N/A | Already aligned with modern ecosystem versions (`commander@15`, `zod@4`, `yaml@2.9`, `semver@7.7+`) | None (keep `semver` updated to `7.8.x` for latest range fixes) | ISC / MIT | **Keep** |
| `openrewrite/rewrite-javascript` | `main` | OpenRewrite JS/TS LST & RPC server | `openrewrite/rewrite` | No | High | Rich LST model | **MSAL (Moderne Source Available License)** — non-OSS, incompatible with `ISC` redistribution | MSAL | **Reject** (license) |
| `dependency-tree` | `^11.0.0` | Recursive JS/TS file dependency tree builder | `madge` | No | Low | Simple adjacency tree | Legacy CJS stack (`detective-*`); `oxc-resolver` or `enhanced-resolve` is far more accurate for modern Node ESM/`exports` | MIT | **Reject** |

---

## Summary of Package Recommendations

- **Adopt:** `jsonc-parser` (for comment-safe `tsconfig.json` / `package.json` edits), `unbash` (for accurate `package.json#scripts` binary extraction in `findUnusedDirectDeps` and tooling checks).
- **Evaluate:** `oxc-parser` + `oxc-resolver` (for fast syntax pre-pass & cross-file module graph resolution), `@ast-grep/napi` (if Nexus wants direct compatibility with `nodejs/userland-migrations` recipes), `@yarnpkg/parsers` (for full Yarn v1/Berry lockfile parsing), `@streamparser/json` (strictly for offline DB generator scripts).
- **Reject:** `recast`, `@babel/*`, `write-file-atomic`, `dependency-tree`, `ts-graphviz` (redundant or superseded), `@renovatebot/osv-offline` (**AGPL-3.0-only**), and `openrewrite/rewrite-javascript` (**MSAL**).
