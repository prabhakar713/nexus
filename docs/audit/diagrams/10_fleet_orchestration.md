# 10. Fleet Orchestration Architecture

```mermaid
flowchart TB
  DASH["Web Dashboard (src/api/dashboard.ts)"] --> SRV["Control-Plane HTTP Server (src/api/server.ts)"]
  SRV --> AUTH["HMAC Bearer Auth (governance.ts) + Rate Limiter"]
  SRV --> CAMP["Campaigns Store (campaigns.ts)"]
  SRV --> Q["DurableJobQueue (job-queue.ts)"]
  SRV --> POOL["WorkerPool (worker-pool.ts)"]
  SRV --> PORT["PortfolioCatalog & Progress (src/portfolio/)"]
  WRK["Remote Worker (nexus worker -> worker-client.ts)"] -->|"Poll & Report"| SRV
  FLEET["Fleet CLI (src/fleet/next.ts, ledger.ts)"] -->|"JSONL Ledger"| DISK["Local Fleet State"]
```
