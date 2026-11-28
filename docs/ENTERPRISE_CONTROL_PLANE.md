# Enterprise Control Plane

Implemented in `src/control-plane/` (`campaigns.ts`, `governance.ts`, `scheduler.ts`, `git-pr.ts`) and wired with `src/org/` and `src/fleet/`.

## Architecture
- **Campaigns (`src/control-plane/campaigns.ts`):** Persistent campaign state, topological wave assignment, effort estimation, and real-data fleet metrics (`nexus fleet-metrics`).
- **Scheduler (`src/control-plane/scheduler.ts`):** Bounded concurrent wave execution with strict workspace isolation, retries, and upstream-failure downstream blocking.
- **Git & PR (`src/control-plane/git-pr.ts`):** Safe branch creation (`nexus/node-<from>-to-<to>/<campaignId>`) and opt-in PR opening.
