# Transitive Dependency Analysis (`TRANSITIVE_DEPENDENCY_ANALYSIS.md`)

- [src/core/dep-graph.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/core/dep-graph.ts) (`findWhyPaths`) computes shortest BFS dependency chains (up to depth 6) across `package-lock.json`, `yarn.lock`, and `pnpm-lock.yaml`.
- `buildDependencyGraph()` (`src/deps/graph.ts`) detects `duplicates`, `peerConflicts`, and `cycles`.
- Every transitive package assessment in `EcosystemDependencyReport` includes `introducedByPaths: string[][]`.
