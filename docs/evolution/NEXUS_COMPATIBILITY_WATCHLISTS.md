# NEXUS Compatibility Watchlists

Implemented in [watchlist.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/intelligence/watchlist.ts) (`CompatibilityWatchlistStore`) and exposed at `GET|POST /api/intelligence/watchlist`:

- Monitors per-app `currentNodeMajor`, `targetNodeMajor`, `frameworks`, `dependencies`, and `nativeAddons` with `orgId` tenant isolation.
- Evaluates against `CompatibilityKnowledgeGraph` + approved `ReleaseIntelligenceCollector` records.
- **Alert Deduplication:** Computes `alertDigest` (SHA-256 of findings); unchanged findings set `deduplicated: true, alertTriggered: false` to prevent alert fatigue.
