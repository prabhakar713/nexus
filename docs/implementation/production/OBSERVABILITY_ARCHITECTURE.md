# Observability Architecture

**Module:** `src/observability/telemetry.ts`

## Structured Logging (`NexusLogger`)

Every log entry (`StructuredLogEntry`) includes:
- `timestamp`, `severity`, `component`, `correlationId`, `operation`, `runtimeVersion`, `message`
- Optional `jobId`, `repoId`, `errorCode`, `durationMs`
- Automatic secret redaction via `redactSecrets()` before storage or emission.

## Metrics (`NexusMetricsCollector`)

Tracks `scanDurationMs`, `filesProcessed`, `findingsDetected`, `depsDurationMs`, `transformationsApplied`, `validationSuccessCount`, `validationFailureCount`, `validationSuccessRate`, `cacheHits`, `cacheMisses`, `cacheHitRatio`, `jobFailures`, and `peakRssMb`.
