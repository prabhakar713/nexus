# NEXUS Knowledge Ingestion Pipeline

1. **Discover & Retrieve:** `fetchNodeReleaseCatalogSnapshot()` or `POST /api/monitor/check` receives candidate snapshots.
2. **Validate & Sanitize:** `UpstreamReleaseRecordSchema.safeParse()` + `sanitizeUntrustedInput()` reject malformed or prompt-injected inputs.
3. **Conflict & Staleness Check:** `ReleaseIntelligenceCollector.ingest()` detects duplicate/conflicting subjects and flags records older than `maxAgeDays` (`180`).
4. **Graph Impact Linking:** `runCompatibilityMonitor()` queries `CompatibilityKnowledgeGraph.queryByTarget()` to identify affected recipes.
5. **Approval & Persistence:** Records persist atomically (`writeOutputAtomic`) in `release-collector.json`; `approveRecord()` requires `platform-admin` / `security-reviewer` / `approver` RBAC.
