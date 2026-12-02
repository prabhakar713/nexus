# Migration Guide: Node.js 18 → Node.js 24

- **Transition Profile:** `resolveVersionTransition(18, 24)` (`intermediateNodeRequired: false`)
- **Key Runtime Deltas:** OpenSSL `3.0.x -> 3.5.x`, V8 `10.2 -> 13.6`, `require(esm)` enabled, deprecated `url.parse` / `util.isArray` / `SlowBuffer` / `fs.F_OK`
- **CLI Entrypoint:** `nexus recommend <dir> --from 18 --to 24` and `nexus upgrade <dir> --from 18 --to 24`
