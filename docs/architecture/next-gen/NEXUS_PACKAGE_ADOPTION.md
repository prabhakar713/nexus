# Nexus Package Adoption Strategy (Part 10)

> **Policy:** No duplicate functionality; every package requires a concrete Nexus use case, compatible license (`ISC` / `MIT` / `Apache-2.0` / `BSD`), healthy maintenance, and zero `AGPL-3.0-only` or `MSAL` viral/non-OSS contamination.

## Package Adoption Matrix

| Package | Capability | Existing Nexus Alternative | Benefit | Integration Effort | Decision |
|---|---|---|---|---|---|
| `jsonc-parser` (`^3.3.1`, MIT) | Comment/format-preserving JSON/JSONC edits | `JSON.parse` + `JSON.stringify` (`src/recipes/config/`) | Preserves comments, formatting, trailing commas in `tsconfig.json` & `package.json` | Low | **Adopt** |
| `unbash` (`^6.0.5`, ISC) | Parses shell scripts (`package.json#scripts`) to extract binaries | Regex/substring scan in `findUnusedDirectDeps` (`src/core/dep-graph.ts`) | Eliminates false "unused" flags for CLI tools invoked in npm scripts | Low | **Adopt** |
| `oxc-parser` (`^0.161.0`, MIT) | Ultra-fast Rust/N-API JS/TS/JSX/TSX parser | `ts-morph` (`src/core/project.ts`) | Fast syntax pre-filter skips heavy `ts-morph` ASTs on clean files | Medium | **Evaluate** |
| `oxc-resolver` (`11.24.2`, MIT) | Rust/N-API ESM/CJS/`tsconfig#paths`/`exports` resolver | Manual/per-file path checks | Enables accurate cross-file `ModuleSymbolGraph` resolution | Medium | **Evaluate** |
| `@ast-grep/napi` (`0.51.3`, MIT) | Tree-sitter pattern matching & multi-lang AST | `ts-morph` + `SiteBuilder` | Direct compatibility with `nodejs/userland-migrations` recipes | Medium | **Evaluate** |
| `@yarnpkg/parsers` (`3.1.0`, BSD-2) | Canonical Yarn v1/Berry `yarn.lock` parser | Custom YAML-like parser (`src/core/lockfile.ts`) | Eliminates `partial: true` gaps for Yarn Berry workspaces | Medium | **Evaluate** |
| `@streamparser/json` (`^0.0.26`, MIT) | Streaming JSON parser with early HTTP abort | None (`data/dependency-compat.json` is static) | Powers offline/CI packument indexer scripts without OOM | Low | **Evaluate** (CI/scripts only) |
| `enhanced-resolve` (`5.27.0`, MIT) | Pure-JS Webpack/Node/TS module resolution | None | Pure-JS fallback if native `oxc-resolver` N-API binary is undesirable | Medium | **Evaluate** |
| Mermaid string builder | Architecture & cycle graph diagrams | `src/core/html-report.ts` | Zero external binaries (unlike `ts-graphviz` + `dot`) | Low | **Build internally** |
| Unified diff formatter | Line/hunk diff stats for reports | `src/core/preview.ts` | Zero extra Rust/native deps | Low | **Build internally** |
| `recast` / `@babel/*` | Babel AST + format-preserving print | `ts-morph` + `SiteBuilder` | Redundant; `SiteBuilder` preserves 100% of untouched bytes | High | **Reject** |
| `write-file-atomic` | Atomic temp-file write | `src/core/safe-write.ts` + `write-journal.ts` | Nexus already has journaled atomic writes + SHA-256 verification | Low | **Reject** |
| `dependency-tree` / `ts-graphviz` | Legacy CJS dep tree / Graphviz wrapper | `src/deps/graph.ts` | Superseded by `oxc-resolver` + Mermaid | Low | **Reject** |
| `@renovatebot/osv-offline` | Offline OSV DB | `src/deps/advisories.ts` | **AGPL-3.0-only** license conflict with Nexus `ISC` | Medium | **Reject** (License) |
| `openrewrite/rewrite-javascript` | JS/TS LST RPC server | `ts-morph` | **MSAL** non-OSS license conflict | High | **Reject** (License) |
