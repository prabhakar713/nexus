# NEXUS Pilot Execution Report

Executed via automated pilot harness [phase16-pilot-program.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/phase16-pilot-program.test.ts) on isolated temporary git clones of all 6 fixtures in `nexus/fixtures/pilot/`.

| Profile | Scan & Detect | Dry-Run | SAFE Write | Post-Migration `npm test` | Idempotency (Re-run SAFE=0) | SHA-256 Rollback |
|---|---|---|---|---|---|---|
| **Profile A (`18 -> 22`)** | Pass | Pass | Applied (`>=1` SAFE) | **PASS** | **PASS** (0 new SAFE) | **PASS** (byte-for-byte) |
| **Profile B (`18 -> 24`)** | Pass | Pass | 0 SAFE (no unsafe edits) | **PASS** | **PASS** | N/A (0 edits) |
| **Profile C (`18 -> 24`)** | Pass | Pass | Applied (`>=1` SAFE) | **PASS** | **PASS** (0 new SAFE) | **PASS** (byte-for-byte) |
| **Profile D (`18 -> 24`)** | Pass | Pass | Applied (`>=1` SAFE) | **PASS** | **PASS** (0 new SAFE) | **PASS** (byte-for-byte) |
| **Profile E (`16 -> 24`)** | Pass | Pass | 0 SAFE (`util.isError` manual) | **FAIL (expected manual step)** | **PASS** | N/A (0 edits) |
| **Profile F (`18 -> 24`)** | Pass | Pass | Applied (`>=1` SAFE) | **PASS** | **PASS** (0 new SAFE) | **PASS** (byte-for-byte) |

## Cross-Interface Consistency
- **SDK (`MigrationEngine`) vs HTTP (`POST /api/detect`)**: Matched exact finding counts on `profile-a-express-cjs`.
- **Web Dashboard (`GET /`)**: Returned `200 OK` with `NEXUS Control Plane Dashboard`.
- **Browser Extension (`NexusExtensionApiClient`)**: Verified `checkHealth()` handshake (`ok: true`) against live `startNexusServer`.
