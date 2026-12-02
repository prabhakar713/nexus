# Migration Guide: Node.js 20 → Node.js 24

- **Transition Profile:** `resolveVersionTransition(20, 24)` (`intermediateNodeRequired: false`)
- **Key Runtime Deltas:** OpenSSL `3.0.x -> 3.5.x`, V8 `11.3 -> 13.6`, `fs.Dirent.path` deprecation, `process.assert` removal, `require(esm)` enabled
- **CLI Entrypoint:** `nexus recommend <dir> --from 20 --to 24` and `nexus upgrade <dir> --from 20 --to 24`
