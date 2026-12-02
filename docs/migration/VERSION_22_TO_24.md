# Migration Guide: Node.js 22 → Node.js 24

- **Transition Profile:** `resolveVersionTransition(22, 24)` (`intermediateNodeRequired: false`)
- **Key Runtime Deltas:** OpenSSL `3.0.x -> 3.5.x`, V8 `12.4 -> 13.6`, `URLPattern` global, TypeScript type-stripping, `url.parse` DEP0169, `SlowBuffer` & `fs.F_OK` deprecations
- **CLI Entrypoint:** `nexus recommend <dir> --from 22 --to 24` and `nexus upgrade <dir> --from 22 --to 24`
