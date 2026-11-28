# Runtime Security & TLS Validation

Implemented in `src/runtime/async-security.ts`, `src/core/runtime-probe.ts`, and `src/runtime/verifier.ts`.

## Guarantees
- Verifies `tls.DEFAULT_MIN_VERSION` enforces TLS 1.2 / 1.3 (never weakens `rejectUnauthorized`).
- Redacts tokens/secrets from all runtime stderr captures.
- Strips parent process credentials via `scriptEnv()` before spawning target applications.
