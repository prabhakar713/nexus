# 1. Complete Nexus Architecture

```mermaid
flowchart TB
  subgraph Surfaces["Developer & Operations Surfaces"]
    CLI["CLI (src/cli/index.ts + 30 register* modules)"]
    VSC["VS Code Extension (vscode-extension/extension.js)"]
    BRW["Browser Extension (browser-extension/)"]
    API["Programmatic SDK & HTTP Control Plane (src/api/server.ts)"]
    DASH["Web Dashboard (src/api/dashboard.ts)"]
    MCP["MCP Stdio Server (src/commands/mcp.ts)"]
  end

  subgraph Core["Core Migration & Analysis Engines"]
    SCAN["Scanner & Discovery (src/scanner/, src/enterprise/multi-service.ts)"]
    DET["AST & Config Detection (src/detect/, 65 rules)"]
    KB["Compatibility KB & Engine (src/kb/, src/compat/)"]
    DEPS["Dependency & Lockfile Intel (src/deps/, src/core/lockfile.ts)"]
    INTEL["API, Kafka, TS/Module & Recommendation (src/intelligence/)"]
    PLAN["Planners (project-plan, migration-planner, path-planner)"]
    REC["Recipe Engine (src/recipes/, src/core/runner.ts)"]
  end

  subgraph Safety["Safety, Validation & Control Plane"]
    GATE["Confidence Gates (SAFE/REVIEW/UNPROVEN) & Risk Gates"]
    WRITE["Safe Writes & Journal (safe-write.ts, write-journal.ts)"]
    RB["Rollback Manifests (src/enterprise/rollback.ts)"]
    VAL["Validation & Runtime Verifier (validate.ts, validation-pipeline.ts, runtime/verifier.ts)"]
    AI["Bounded AI Layer (src/ai/ — default none)"]
    FLEET["Fleet, Campaigns & Portfolio (src/control-plane/, src/fleet/, src/portfolio/)"]
  end

  CLI --> Core
  VSC --> CLI
  BRW --> API
  API --> DASH
  API --> Core
  MCP --> Core
  Core --> GATE --> WRITE --> VAL
  WRITE --> RB
  AI -.->|"Optional / Validator-Gated"| REC
  FLEET --> API
```
