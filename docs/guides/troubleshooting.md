# Troubleshooting Guide

## Common Issues
1. **`EPERM 127.0.0.1` in HTTP tests (`server.ts`, `replay-template.test.ts`):**
   - **Cause:** Restricted sandbox blocks loopback socket binding/connections.
   - **Fix:** Run Vitest with loopback networking permitted.
2. **Recipe purity failure in `test/sandbox.test.ts`:**
   - **Cause:** A module under `src/recipes/` imported `fs`, `http`, `process`, or `Date`.
   - **Fix:** Keep `src/recipes/` pure functions of source text; inject timestamps or move I/O to `src/control-plane/` or `src/core/`.
3. **`TS1294` (`erasableSyntaxOnly`) lint warning in TypeScript:**
   - **Cause:** Constructor parameter properties (`constructor(private readonly x: string)`).
   - **Fix:** Declare fields explicitly and assign inside the constructor body.
4. **Refused `--write` (`NX-E606` or dirty Git working tree):**
   - **Fix:** Commit or stash changes first so rollback manifests remain clean, or pass `--force` only on disposable test fixtures.

See [FAQ](../FAQ.md) and [Extended Troubleshooting](../TROUBLESHOOTING.md).
