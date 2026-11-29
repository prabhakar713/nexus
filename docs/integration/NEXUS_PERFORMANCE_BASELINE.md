# NEXUS Performance Baseline

- **Full `196`-file Vitest Suite:** ~`34–37s`.
- **Phase 10 Compat Graph (`1,000` records):** `16.94 ms` build, `0.40 ms` for `1,000` indexed queries.
- **Phase 12 Portfolio Scale (`10,000` repos):** `1.66 ms` ingest, `1.01 ms` technology summary.
- **Phase 6 Durable Queue (`1,000` jobs):** `5.23 ms` enqueue, `15.10 ms` worker dispatch.
