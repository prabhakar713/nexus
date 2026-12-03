# Semantic Analysis Design (`SEMANTIC_ANALYSIS_DESIGN.md`)

## 1. Binding & Scope Resolution
`src/ast/intelligence.ts` reuses `resolveExpression()`, `declarationsOf()`, `staticString()`, and `norm()` from [src/core/binding.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/core/binding.ts):
- **Destructured & Aliased Imports:** `const { Buffer: NodeBuffer } = require("node:buffer")` resolves `NodeBuffer` to `{ module: 'buffer', imported: 'Buffer', how: 'destructured', confidence: 'SAFE' }`.
- **Namespace & Named ESM Imports:** `import { spawn as sp } from 'node:child_process'` resolves `sp` to `node:child_process#spawn`.
- **`createRequire()` Support:** `resolveExpression` traces `module.createRequire(import.meta.url)` bindings back to `node:module`.
- **Shadowed Locals:** `declarationsOf(id)` distinguishes locally declared classes/functions/parameters (`class Buffer {}`, `function helper(NodeBuffer)`) from unshadowed globals or Node built-in imports.
- **Type-Aware Refinement:** When integrated with `analyzeCompatibilityV2(..., { typeAware: true })`, `applyTypeAwarePass()` (`src/detect/type-aware.ts`) disambiguates receiver and argument types using TypeScript's `TypeChecker`.
