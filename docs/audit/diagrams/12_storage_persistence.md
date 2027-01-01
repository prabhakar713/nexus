# 12. Storage and Persistence Architecture

```mermaid
flowchart TB
  GIT["Workspace .git/nexus-recovery/"] -->|"In-flight write journal"| JRN["write-journal.ts"]
  ENT["Enterprise state (Git metadata, or legacy .nexus-enterprise/)"] -->|"rollback-<id>.json + snapshots/*.bak"| RB["rollback.ts"]
  REV["Workspace .nexus-review/"] -->|"fix-history.json + last-scan.json"| FIX["fix-history.ts"]
  CP[".nexus-control-plane/"] -->|"job-queue.json, workers.json, portfolio.json, campaigns/*.json"| SRV["api/server.ts"]
  PLG[".nexus/plugins.json"] -->|"Installed plugins registry"| PM["plugins/manager.ts"]
  AUD["Audit JSONL (--audit-log)"] -->|"SHA-256 hash-chained events"| LOG["audit.ts"]
```

New enterprise transactions in Git worktrees use a project-specific directory in Git metadata, so creating a lock, history record, or checkpoint does not dirty the working tree. Standalone folders and existing legacy state retain the established `.nexus-enterprise/` location. If both locations contain state, NEXUS refuses to operate until the operator reconciles them. VS Code rollback manifests retain their existing location.
