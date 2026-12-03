# Dependency Intelligence Architecture (`DEPENDENCY_INTELLIGENCE_ARCHITECTURE.md`)

## Overview
[src/deps/ecosystem-intel.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/deps/ecosystem-intel.ts) unifies Nexus's lockfile parser (`src/core/lockfile.ts`), dependency graph (`src/deps/graph.ts`), transitive path finder (`src/core/dep-graph.ts`), native ABI classifier (`src/deps/native.ts`), strategy planner (`src/deps/planner.ts`), and offline compat DB (`data/dependency-compat.json`).

```mermaid
flowchart TD
  Dir["Project / Monorepo"] --> Graph["buildDependencyGraph() + readLockfile()"]
  Graph --> Native["classifyNativeModules()"]
  Graph --> Plan["planDependencyUpgrade()"]
  Graph --> Why["findWhyPaths() + findUnusedDirectDeps()"]
  Plan --> Matrix["Per-Node 14..24 Matrix + 7-Way Category"]
  Native --> Matrix
  Why --> Matrix
  Reg["Optional RegistryMetadataProvider (HTTPS, cached, rate-limited)"] --> Matrix
  Matrix --> Out["EcosystemDependencyReport (CLI deps-ecosystem + SDK)"]
```
