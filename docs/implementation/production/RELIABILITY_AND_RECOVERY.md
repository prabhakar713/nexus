# Reliability and Recovery

**Modules:** `src/resilience/execution-guard.ts`, `src/control-plane/job-queue.ts`, `src/core/write-journal.ts`

## Failure Classification & Retry Policy

- `classifyFailure(err)` separates `'transient-infrastructure'` (`ETIMEDOUT`, `ECONNRESET`, `ECONNREFUSED`, `EAI_AGAIN`, `429`, `503`), `'application-failure'`, and `'cancelled'`.
- `runWithRetry(fn, opts)` applies exponential backoff with optional jitter ONLY to transient infrastructure failures, and **never** retries when `idempotent: false` or when `AbortSignal` is aborted.
- `DurableJobQueue` persists job states atomically (`withExclusiveLock` + `writeOutputAtomic`) with dedupe keys, TTL expiration, and dead-letter queue support.
