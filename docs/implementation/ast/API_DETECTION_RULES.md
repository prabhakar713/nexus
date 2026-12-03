# API Detection Rules (`API_DETECTION_RULES.md`)

## 1. Reusable Rule Registry (`AstRuleRegistry`)
Rules are decoupled from traversal in [src/ast/intelligence.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/ast/intelligence.ts) and registered in `DEFAULT_AST_REGISTRY`:

| Rule ID | API / Pattern | Source → Target | Status | Evidence |
|---|---|---|---|---|
| `NX-AST-BUFFER-CTOR` | `Buffer()` / `new Buffer()` (global, aliased, destructured, namespace) | `10 → 14+` | `deprecated` | `DEP0005` (`nodejs.org/api/deprecations.html#DEP0005`) |
| `NX-AST-CJS-IN-ESM` | Unbound `require`, `__dirname`, `__filename` in `.mjs`/`.mts`/`"type": "module"` | `14 → 20+` | `interop-risk` | `nodejs.org/api/esm.html` |
| `NX-AST-CHILD-PROCESS-SHELL` | `spawn`/`spawnSync`/`execFile`/`execFileSync` with array args + `{ shell: true }` | `22 → 24` | `deprecated` | `DEP0190` (`nodejs.org/api/deprecations.html#DEP0190`) |
| `NX-AST-CRYPTO-WEAK-CIPHER` | `crypto.createCipheriv` / `createHash` with `bf-cbc`, `rc4`, `des*`, `md4` | `17 → 18+` | `removed` | OpenSSL 3 (`nodejs.org/en/blog/release/v18.0.0`) |

All 65 existing `ALL_RULES` (`src/detect/rules.ts`) remain active alongside `DEFAULT_AST_REGISTRY` inside `analyzeCompatibilityV2()`.
