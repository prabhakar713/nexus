# NEXUS Ecosystem Intelligence Architecture

- **Trusted Allowlist Sources:** Official Node.js release index (`https://nodejs.org/dist/index.json` via `fetchNodeReleaseCatalogSnapshot()`), offline `data/knowledge-base.json` (`121` entries), `data/dependency-compat.json` (`200` packages), and operator-submitted advisory/changelog snapshots.
- **Provenance & Validation:** Every ingested record stores `sourceType`, `sourceUrl`, `retrievedAt`, `affectedMajors`, `confidence` (`verified-fact` | `inferred`), and `checksumSha256`, validated by `UpstreamReleaseRecordSchema` (`zod`) and sanitized via `sanitizeUntrustedInput()`.
- **Zero-Auto-Promotion Rule:** External or AI-suggested facts enter `pending-review` and never overwrite approved recipes or KB entries without maintainer approval.
