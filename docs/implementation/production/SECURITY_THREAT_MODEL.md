# Security Threat Model (STRIDE)

**Scope:** Nexus CLI, SDK, HTTP Control-Plane API (`src/api/server.ts`), Repository Scanner, Recipe Engine, and Isolated Runtime Validator.

## Assets & Trust Boundaries

```mermaid
flowchart LR
  U["Untrusted Repo / Manifests / Archives"] -->|"Boundary 1: Repo Guard"| S["Scanner & AST Engine"]
  S -->|"Boundary 2: Pure Recipes"| T["Transformation Engine"]
  U -->|"Boundary 3: Container / Isolated Workspace"| R["Runtime Validator"]
  C["API Client"] -->|"Boundary 4: Loopback + HMAC Auth + Rate Limit"| A["HTTP Server"]
```

## STRIDE Matrix

| Threat | Category | Impact | Mitigation Control | Residual Risk |
| --- | --- | --- | --- | --- |
| Symlink / Path Traversal / Zip-Slip | Tampering / Info Disclosure | Read host files outside repo | `validateSafeRepoPath`, `validateArchiveEntryPath`, `followSymbolicLinks: false` | OS-level hardlinks inside same volume |
| Malicious lifecycle scripts (`preinstall`) | Elevation of Privilege | Host RCE during `npm install` | `--ignore-scripts` in CI, `network=none` & non-root `65534:65534` in container | Host fallback has reduced isolation if Docker absent |
| Secret leakage in logs/reports | Info Disclosure | Credential compromise | `redactSecrets()` in `NexusLogger`, `isolated-runner.ts`, and `intelligence-report.ts` | Custom non-standard secret formats |
| API DoS / Host-header spoofing | DoS / Spoofing | Resource exhaustion | `isAllowedLoopbackHostHeader`, per-IP rate limiting, `BoundedExecutionPool` | Unauthenticated local calls if `authSecret` omitted |
