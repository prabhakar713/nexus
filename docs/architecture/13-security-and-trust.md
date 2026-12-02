# 13 — Security and Trust Boundaries

**Diagram:** [22-security-trust-boundaries.mmd](diagrams/22-security-trust-boundaries.mmd)

- **Input & File-System Trust Boundary (`src/core/files.ts`):** Never follows symlinks, skips files `> 2 MiB` and non-UTF-8 files.
- **Recipe Purity Boundary (`test/sandbox.test.ts`):** Enforces that `src/recipes/` and `src/detect/` cannot import `node:fs`, `node:net`, `node:http`, or `node:child_process`.
- **Clean-Git & Atomic Write Boundary (`src/core/git.ts`, `src/core/safe-write.ts`):** Refuses `--write` on dirty trees (`exit 2`); verifies outside-range bytes and re-parses before committing writes.
- **Egress & Secret Redaction (`src/core/egress.ts`):** Reports contain file paths and line numbers only (never source text); `redactSecrets()` strips keys/tokens/credentials.
- **HTTP Control-Plane Boundary (`src/api/server.ts`, `src/control-plane/governance.ts`):** HMAC-SHA256 Bearer tokens (`assertTokenAuthorized`), RBAC (`ACTION_ROLES`), `x-nexus-org` tenant isolation, per-IP rate limiting, and CSP-locked Web Dashboard (`src/api/dashboard.ts`) using `textContent` only.
