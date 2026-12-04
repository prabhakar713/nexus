# Nexus AST Intelligence Engine (Part 4)

---

## 1. Design Synthesis from Researched Engines

| Concept | Source Project | How Nexus Adopts It |
|---|---|---|
| Fast syntax pre-filter & module graph | `knip` (`oxc-parser` + `oxc-resolver`) | Skip `ts-morph` on files with zero candidate Node APIs; resolve cross-file aliases & `tsconfig#paths` |
| Single-DFS rule indexing | `ast-grep` (`CombinedScan`) | Dispatch applicable rules in one AST traversal per file instead of N independent walks |
| Structural pattern matching + utils | `userland-migrations` (`@nodejs/codemod-utils`) | Reuse `resolveBindingPath` / `getNodeImportStatements` / `getNodeRequireCalls` semantics |
| Byte-preserving surgical edits | Nexus `SiteBuilder` (`src/core/edit.ts`) | Keep `SiteBuilder` instead of `recast` so untouched whitespace/comments/CRLF/BOM are 100% preserved |
| Semantic type disambiguation | TypeScript Compiler API (`src/detect/type-aware.ts`) | Use `TypeChecker` selectively when syntactic binding alone cannot prove receiver/argument types |

---

## 2. Three-Tier Analysis Strategy: AST vs. Semantic vs. Regex

| Analysis Tier | When to Use | Examples in Nexus | Why |
|---|---|---|---|
| **Tier 1: Fast Syntax / AST Matching** | JS/TS/JSX/TSX imports, `require()`, member calls, literals, CJS/ESM syntax | `util.log(...)`, `fs.F_OK`, `import ... assert {}`, `new Buffer('x')`, `process.mainModule` | Eliminates comment/string false positives; provides exact `(line, column, start, end)` offsets. |
| **Tier 2: Semantic & Type-Aware Analysis** | Receiver or argument type is ambiguous syntactically (variables, wrappers, shadowed globals) | `fs.truncate(fd)` (`fd` is `number` vs `string`), `crypto.createCipher` vs custom class, `url.parse`, `req.headers` | Uses `ts-morph` `TypeChecker` + Pass-1 `ModuleSymbolGraph` (`oxc-resolver`) to eliminate false positives without guessing. |
| **Tier 3: Bounded Regex / Structured Parsers** | Non-JS/TS config files (`Dockerfile`, `.nvmrc`, `Jenkinsfile`, CLI flags) | `FROM node:18-alpine`, `--openssl-legacy-provider`, `engines.node` | YAML/JSON/JSONC use real parsers (`yaml`, `jsonc-parser`); regex is strictly restricted to flat text formats (`Dockerfile`, `.nvmrc`, `Jenkinsfile`). |

---

## 3. Unified Source-Code Analysis Pipeline (`src/detect/` + `src/core/binding.ts`)

1. **Parse JS/TS/JSX/TSX:** Use `oxc-parser` (evaluated fast pre-pass) -> `ts-morph` (`newAnalysisProject()` with `allowJs: true, skipLoadingLibFiles: true`).
2. **Resolve Imports, Exports & Aliases:**
   - **Intra-file:** `src/core/binding.ts` (`resolveExpression`, `staticString`) & `src/recipes/bind.ts` (`moduleRefOf`).
   - **Cross-file (New Pass 1):** `ModuleSymbolGraph` (`src/intelligence/`) resolves `import { encrypt } from './crypto-helper'` via `oxc-resolver` so exported wrappers around deprecated Node APIs are flagged at both definition and call sites.
3. **Detect CJS vs. ESM:** Check `package.json#type`, `.mjs`/`.cjs` extensions, static `import`/`export` vs `require()`/`module.exports`, and `import.meta` / `__dirname` usage.
4. **Configurable Rules & Exact Locations:** Declarative YAML/TS rules (`src/declarative/` + `ALL_RULES`) emit 1-based `(line, column)` and UTF-16 byte spans (`start`, `end`), never relying on regex for JS/TS code.
