# 2. Internal Module Dependency Graph

```mermaid
flowchart LR
  CLI["cli/*"] --> CMD["commands/*"]
  CLI --> UPG["upgrade/*"]
  CLI --> ENT["enterprise/*"]
  CLI --> API["api/*"]
  API --> INTEL["intelligence/*"]
  API --> HEAL["healing/*"]
  API --> CP["control-plane/*"]
  API --> PORT["portfolio/*"]
  UPG --> CMD
  UPG --> KB["kb/*"]
  UPG --> DET["detect/*"]
  UPG --> REC["recipes/*"]
  ENT --> INTEL
  ENT --> HEAL
  ENT --> CORE["core/*"]
  INTEL --> SCAN["scanner/*"]
  INTEL --> COMPAT["compat/*"]
  INTEL --> DEPS["deps/*"]
  DEPS --> CORE
  DET --> CORE
  REC --> CORE
  HEAL --> RUNTIME["runtime/*"]
  HEAL --> CORE
  AI["ai/*"] --> HEAL
  AI --> INTEL
  AI --> CORE
```
