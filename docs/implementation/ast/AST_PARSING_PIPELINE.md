# AST Parsing Pipeline (`AST_PARSING_PIPELINE.md`)

## 1. Technology Selection
- **`ts-morph` (`^28.0.0`) + TypeScript `6.0.2` Compiler API:** Natively parses JavaScript, TypeScript, JSX, TSX, CommonJS, ES modules, dynamic `import()`, top-level `await`, and modern ECMAScript syntax in a single parser with symbol-table and optional `TypeChecker` access (`src/detect/type-aware.ts`).
- **Why `@babel/*`, `recast`, and `jscodeshift` were not added:** Redundant with TypeScript 6.0.2 already in `package.json`, and Nexus's `SiteBuilder` preserves 100% of untouched bytes without `recast`.

## 2. Execution Flow

```mermaid
sequenceDiagram
  participant Engine as analyzeAstProject()
  participant Filter as hasCandidateAstTokens()
  participant Cache as AST_CACHE (SHA-256)
  participant Proj as ts-morph Project
  participant Reg as AstRuleRegistry

  Engine->>Filter: ts.preProcessFile + CANDIDATE_TOKENS
  alt Clean file
    Filter-->>Engine: skip
  else Candidate file
    Engine->>Cache: lookup(sha256(rel|pkgType|target|rules|text))
    alt Cache miss
      Engine->>Proj: createSourceFile(abs, text)
      Proj->>Reg: rule.match(sf, ctx)
      Reg-->>Engine: AstFindingV2[]
      Engine->>Proj: removeSourceFile(sf)
    end
  end
```
