# NEXUS Continuous Intelligence Dashboard

Exposed in the **Workers, Coverage & Plugins / Operations** tab of [dashboard.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/api/dashboard.ts) backed by real stored data in [server.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/api/server.ts):

- **Knowledge Freshness (`GET /api/intelligence/freshness`):** Displays `countsByState` and per-record staleness/conflict explanations.
- **Watchlists (`GET /api/intelligence/watchlist`):** Displays monitored apps, deduplication status, and compatibility findings.
- **Failure Intel (`GET /api/intelligence/failures`):** Displays sanitized failure counts by category and regression hints.
- **Recipe Health (`GET /api/intelligence/recipe-health`):** Displays `healthy`, `degraded`, `stale-knowledge`, and `disabled` recipe counts.
