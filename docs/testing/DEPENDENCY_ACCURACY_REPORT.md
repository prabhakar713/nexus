# Dependency Analysis Accuracy Report

**Test Suite:** `nexus/test/phase3-deps-accuracy.test.ts` (`3 passed (3)`, `41ms`)

## Scale & Accuracy Coverage

```mermaid
flowchart TD
  L[Lockfiles: npm / Yarn v1 / pnpm] --> P[parseYarnLock & Lockfile Parsers]
  P --> G[buildDependencyGraph]
  G --> D[Duplicate Version Detection]
  G --> C[Multi-Version Peer Conflict Check]
  G --> O[Overrides / Resolutions / Workspaces]
```

| Scenario | Tested Scale | Verified Outcomes |
|---|---|---|
| Large dependency graphs | `100`, `300`, `500`, `1,050` packages | Graph construction completes cleanly with accurate node/edge counts |
| Duplicate versions | Multi-version `react` & transitive trees | All installed versions recorded in `installedVersions` |
| Peer dependency conflicts | Multi-version peer mismatches | `peerConflicts` checks every installed version, not only index `0` |
| Deprecated & native packages | Known deprecated + native addon markers | Flagged accurately without false negatives |
| Overrides & workspaces | npm `overrides`, Yarn `resolutions`, pnpm `overrides`, workspace links | Parsed and reflected in graph resolution |
| Malformed inputs | Corrupt/malformed `package.json` | Fails safely without uncaught crashes |
