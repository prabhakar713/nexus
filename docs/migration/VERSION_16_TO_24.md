# Migration Guide: Node.js 16 → Node.js 24

- **Transition Profile:** `resolveVersionTransition(16, 24)` (`intermediateNodeRequired: true`)
- **Recommended Verification Hops:** `16 -> 18 -> 20 -> 22 -> 24`
- **Key Runtime Deltas:** OpenSSL `1.1.1 -> 3.5.x`, V8 `9.4 -> 13.6`, npm `8.x -> 11.x`
- **CLI Entrypoint:** `nexus recommend <dir> --from 16 --to 24` and `nexus upgrade <dir> --from 16 --to 24`
