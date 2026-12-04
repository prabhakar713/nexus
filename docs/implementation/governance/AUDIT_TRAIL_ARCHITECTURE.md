# Audit Trail Architecture

**Module:** `src/enterprise/compliance-governance.ts` (`GovernanceAuditLog`)

## Recorded Events

`GovernanceAuditLog.append()` persists `auditId`, `timestamp`, `actor`, `action`, `targetId`, `previousValue`, `newValue`, `reason` (redacted via `redactSecrets()`), and `migrationId`.

> **Storage Guarantee Note:** Local JSON append logs enforce append-only behavior in application workflows; cryptographic/WORM immutability requires external enterprise log-sink integration.
