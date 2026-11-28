# Async & Event-Loop Runtime Validation

Implemented in `src/runtime/async-security.ts` (`runAsyncAndTlsChecks`).

## Deterministic Checks
- `AbortController` signal propagation.
- `Readable` → `Writable` stream backpressure completion (`highWaterMark: 1`).
- Event-loop responsiveness measured via `perf_hooks.monitorEventLoopDelay`.
