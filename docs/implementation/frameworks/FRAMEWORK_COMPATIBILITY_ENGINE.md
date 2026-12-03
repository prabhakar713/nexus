# Framework Compatibility Engine

**Module:** `src/intelligence/framework-intelligence.ts` (`analyzeFrameworkAndTsIntelligence`)

## Architecture

```mermaid
flowchart LR
  D["detectTechnologyStack()"] --> R["TechnologyStackReport"]
  T["analyzeTypeScriptConfigDeep() + analyzeTypeScriptAndModules()"] --> R
  A["analyzeFrameworkAstPatterns()"] --> R
  R --> F["filterFrameworkFindings(findings, domain)"]
```

Framework findings (`domain: 'framework'`) are kept distinct from `runtime`, `typescript`, and `build-tool` findings; optional framework upgrades (e.g., Express 4 -> 5) are never forced as runtime requirements.
