# NEXUS Continuous Intelligence Security

- **Untrusted Input Boundary:** External release notes, changelogs, and failure diagnostics are treated as untrusted data:
  - Schema-validated via `UpstreamReleaseRecordSchema` (`zod`).
  - Prompt-injection sanitized via `sanitizeUntrustedInput()`.
  - Secret-redacted via `redactSecrets()` before persistence (`FailureIntelligenceStore`).
  - HTTPS allowlist enforced in `fetchNodeReleaseCatalogSnapshot()` (`https://nodejs.org`).
- **Governance & Isolation:**
  - `RecipeGovernanceRegistry` + `ReleaseIntelligenceCollector` require RBAC authorization (`platform-admin` / `approver`) before promoting records.
  - Watchlist and portfolio endpoints enforce `x-nexus-org` tenant isolation.
  - AI never independently authorizes or mutates approved production recipes.
