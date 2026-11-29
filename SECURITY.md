# Security Policy — NEXUS

## Security Model
NEXUS is designed for regulated, air-gapped, and banking Node.js environments:
1. **Offline-First & Zero-Egress Default:** Core scanning, detection, planning, and AST recipes execute offline without uploading repository source code.
2. **Read-Only Default:** CLI commands never modify target repositories unless `--write` is explicitly supplied on a clean Git working tree (or `--force`).
3. **Plugin Isolation:** Untrusted plugins execute in a stripped-env child process (`src/plugins/sandbox-runner.ts`) with heap and timeout caps.
4. **Control-Plane & Multi-Tenant Enforcement:** `/api/*` supports HMAC-SHA256 Bearer RBAC (`assertTokenAuthorized`), and `/api/portfolio/*` enforces server-side `x-nexus-org` tenant isolation (`assertTenantAccess`).
5. **No Secret Leakage:** Reports, audit logs, and CSV/JSON exports omit source code, `.env*`, PEM/key contents, and credentials.

## Reporting a Vulnerability
Do not open public issues with exploit details or sensitive repository data. Report security findings internally to the NEXUS maintainers / security team with reproduction steps and affected file paths.
