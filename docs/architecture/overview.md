# System Architecture Overview

NEXUS is organized as a modular TypeScript ESM platform (`dist/` compiled from `src/`) with zero required external services.

```mermaid
flowchart LR
  User["CLI / SDK / HTTP Server / VS Code"] --> Scanner["Scanner & Detect (src/scanner, src/detect)"]
  Scanner --> Intel["Version & Compat Intelligence (src/compat, src/intelligence, src/deps)"]
  Intel --> Planner["Migration & Wave Planner (migration-planner.ts, campaigns.ts)"]
  Planner --> Runner["Confidence-Gated AST Runner (src/core/runner.ts, src/recipes)"]
  Runner --> Verify["Runtime & Validation Pipeline (src/runtime, src/healing)"]
  Runner --> Journal["Write-Journal & SHA-256 Rollback (src/core/write-journal.ts)"]
  Plugins["Plugin SDK & Sandbox Runner (src/plugins)"] --> Runner
  Portfolio["Multi-Tenant Portfolio (src/portfolio)"] --> Intel
```

## Core Layers
1. **Detection & Scanning (`src/scanner/`, `src/detect/`):** Read-only discovery of Node versions, `NX-R*` AST patterns, and config files (`Dockerfile`, `.nvmrc`, CI).
2. **Intelligence & Knowledge (`src/compat/`, `src/deps/`, `src/intelligence/`):** Node `14..24` release catalog, indexed `CompatibilityKnowledgeGraph`, `EcosystemCompatMatrix`, `ReleaseIntelligenceCollector`, `RecipeFactory`, `CoverageExplorer`, and `CompatMonitor`.
3. **AST & Recipe Engine (`src/core/`, `src/recipes/`):** Pure `ts-morph` recipes (`SAFE` / `REVIEW` / `UNPROVEN` confidence gates) + atomic write-journal rollback.
4. **Extensibility (`src/plugins/`, `src/sdk/`):** `defineNexusPlugin()`, `PluginExtensionHost`, child-process `sandbox-runner.ts`, topological `resolver.ts`, `trust.ts` (L1–L5 certification), and `LocalPluginRegistry`.
5. **Control Plane & Enterprise Portfolio (`src/control-plane/`, `src/portfolio/`, `src/api/server.ts`):** `DurableJobQueue`, `WorkerPool`, `MigrationCampaign`, multi-tenant `PortfolioCatalog`, `prioritizePortfolio()`, and HTTP Control-Plane server.
