# Configuration Guide

## Environment Variables
See [.env.example](../../.env.example) for the safe template:
- `NEXUS_HOST` (default `127.0.0.1`) & `NEXUS_PORT` (default `4310`) — Control-Plane server bind address.
- `NEXUS_AUTH_SECRET` — HMAC-SHA256 signing secret (min 16 chars) enabling Bearer auth on `/api/*`.
- `NEXUS_AUDIT_LOG` — Path for tamper-evident JSONL hash-chained audit logs.
- `ANTHROPIC_API_KEY` — Optional live Claude API key (disabled by default; zero-egress deterministic mode is the default).

## Project Configuration (`nexus.config.json`)
Supports `sourceMajor`, `targetMajor`, `strategy`, `bankingProfile`, `typeAware`, `include`, `exclude`, and `pluginAllowlist` (`src/enterprise/project-config.ts`).

See [Full Configuration Reference](../CONFIGURATION_REFERENCE.md).
