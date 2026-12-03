# AST Implementation Changelog (`AST_IMPLEMENTATION_CHANGELOG.md`)

## Feature Branch: `feat/next-gen-scanner-compat`

### Added
- `src/ast/intelligence.ts`: `analyzeAstProject()`, `AstRuleRegistry`, `createDefaultAstRegistry()`, `DEFAULT_AST_REGISTRY`, `hasCandidateAstTokens()`, `AstFindingV2`, `AstAnalysisResult`.
- `test/ast-intelligence.test.ts`: Positive/negative AST rules, CJS/ESM/TS/JSX/TSX, false-positive suppression, malformed syntax, v2 integration, and 120-file benchmark.
- `docs/implementation/ast/*.md`: 8 AST engine documentation files.

### Modified
- `src/compat/engine-v2.ts`: Wired `analyzeAstProject()` into `analyzeCompatibilityV2()`.
- `src/sdk/index.ts`: Exported AST intelligence engine and registry types/functions.
- `README.md`: Updated test file count (`249 / 249`).

### Dependencies Introduced
- **None** (`0` new packages).
