# Cross-File & Module Symbol Analysis

Implemented in `src/sdk/index.ts` (`scanProjectTwoPass`) and `src/intelligence/module-graph.ts` (`buildModuleSymbolGraph`, `updateFileInGraph`).

## Capabilities
- Resolves internal relative `import` / `require` edges across `.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, and index barrels.
- Indexes exported public symbols (`getExportedDeclarations()`).
- Detects internal circular module dependencies (`internalCycles`) and dynamic `import()` / `require(expr)` sites.
- Supports incremental single-file graph updates (`updateFileInGraph`) without re-parsing the entire repository.
