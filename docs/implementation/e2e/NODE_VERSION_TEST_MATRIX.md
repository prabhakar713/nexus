# Node.js Version Test Matrix

**Module:** `src/e2e/runtime-discovery.ts`

## Supported Runtimes & 15 Transitions

`SUPPORTED_NODE_MAJORS = [14, 16, 18, 20, 22, 24]`

`buildMigrationTransitionMatrix()` generates all 15 ordered transitions (`14->16`, `14->18`, `14->20`, `14->22`, `14->24`, `16->18`, `16->20`, `16->22`, `16->24`, `18->20`, `18->22`, `18->24`, `20->22`, `20->24`, `22->24`) along with explicit multi-hop paths (e.g., `[14, 16, 18, 20, 22, 24]`).

## Runtime Selection Flow

```mermaid
flowchart LR
  P["Probe process.execPath, .tools/node-v*, ~/.nvm"] --> V["Run node -v"]
  V -- "Exit 0" --> A["Mark runtime available"]
  V -- "Error / bad CPU type" --> U["Mark unavailable with reason"]
```

## Local Host Verification Status

- **Node.js `v16.20.2` (darwin-arm64):** Available and executed in real E2E tests.
- **Node.js `v24.22.3` (darwin-arm64):** Available and executed in real E2E tests.
- **Node.js 14 (x64 binary), 18, 20, 22:** Unavailable on this arm64 host without Docker/Rosetta; reported honestly as `environment-failure` when targeted.
