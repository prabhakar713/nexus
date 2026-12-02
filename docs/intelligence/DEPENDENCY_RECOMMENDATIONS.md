# Intelligent Dependency Recommendations

**Modules:** `src/deps/intelligence.ts`, `src/deps/planner.ts`, `src/deps/graph.ts`

Every dependency is evaluated against lockfile metadata (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), `data/dependency-compat.json`, offline OSV advisories, native module ABI (`napi` vs `v8-abi`), and peer dependency constraints, then classified into 5 categories:

| Category | Label | Meaning |
|---|---|---|
| `A-safe-upgrade` | Category A – Safe upgrade | Compatible update without peer/native conflicts |
| `B-controlled-upgrade` | Category B – Controlled upgrade | Requires config/peer/native rebuild adjustments |
| `C-major-migration` | Category C – Major migration | High-priority/major breaking-change upgrade |
| `D-replacement-recommended` | Category D – Replacement recommended | Deprecated/legacy package with modern Node 24 alternative |
| `E-manual-intervention` | Category E – Manual intervention | No compatible automatic target or unresolved blocker |

Nexus never recommends a package version solely because it is the newest; targets are bounded by Node 24 runtime, peer, and framework constraints.
