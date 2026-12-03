# 5. Compatibility Analysis Pipeline

```mermaid
flowchart LR
  KBJSON["data/knowledge-base.json (121 entries)"] --> KB["planMigration() (src/kb/index.ts)"]
  DEPJSON["data/dependency-compat.json (200 records)"] --> DEPS["evaluateInstance() (src/core/dependency-compat.ts)"]
  LOCK["Lockfiles (npm / Yarn / pnpm)"] --> GRAPH["buildDependencyGraph() (src/deps/graph.ts)"]
  KB --> ENG["CompatibilityKnowledgeEngine (src/compat/knowledge-engine.ts)"]
  RULES["ALL_RULES (65) + DETECT_RULE_TO_RECIPES"] --> ENG
  GRAPH --> INTEL["analyzeDependencyIntelligence() (Categories A-E)"]
  DEPS --> INTEL
  ENG --> REC["buildEnterpriseRecommendations()"]
  INTEL --> REC
```
