# Dependency Discovery Engine (`DEPENDENCY_DISCOVERY_ENGINE.md`)

Reuses [src/core/lockfile.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/core/lockfile.ts) and [src/deps/graph.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/deps/graph.ts) to discover:
- `package.json` (root + monorepo workspace packages)
- `package-lock.json` (v1/v2/v3), `npm-shrinkwrap.json`, `yarn.lock` (v1/Berry), `pnpm-lock.yaml` (incl. v9 `snapshots`)
- `prod`, `dev`, `optional`, `peer`, and `transitive` dependencies, plus `duplicates`, `missingFromLockfile`, `nonRegistrySpecifiers`, and `unusedDirectDeps`.
