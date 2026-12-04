# AST Engine Architecture (`AST_ENGINE_ARCHITECTURE.md`)

## 1. Overview
[src/ast/intelligence.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/ast/intelligence.ts) provides Nexus's unified, reusable AST Intelligence Engine built directly on `ts-morph` (`^28.0.0`, TypeScript `6.0.2` Compiler API) and `src/core/binding.ts` (zero extra dependencies introduced).

## 2. Architecture Diagram

```mermaid
flowchart TD
  Caller["SDK / CLI / analyzeCompatibilityV2"] --> Walker["listSourceFiles() + excludeGlobs"]
  Walker --> PreFilter["hasCandidateAstTokens() (ts.preProcessFile + token check)"]
  PreFilter -->|No candidates| Skip["Skip AST (filesSkippedByPreFilter++)"]
  PreFilter -->|Candidates| Cache["SHA-256 Content-Hash AST Cache"]
  Cache -->|Hit| Emit["Emit Cached AstFindingV2[]"]
  Cache -->|Miss| Parse["ts-morph newAnalysisProject()"]
  Parse --> Diag["Syntax Diagnostics Collector"]
  Parse --> Rules["AstRuleRegistry (DEFAULT_AST_REGISTRY)"]
  Rules --> Bind["resolveExpression() + declarationsOf()"]
  Bind --> FP["False-Positive Filters (if(false), shadow, test/mock)"]
  FP --> Emit
```
