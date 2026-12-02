# Migration Guide: Node.js 14 → Node.js 24

- **Transition Profile:** `resolveVersionTransition(14, 24)` (`intermediateNodeRequired: true`)
- **Recommended Verification Hops:** `14 -> 18 -> 20 -> 22 -> 24`
- **Key Runtime Deltas:**
  - OpenSSL `1.1.1 -> 3.5.x` (TLS ciphers, `--openssl-legacy-provider` review)
  - V8 `8.4 -> 13.6` (native addon ABI rebuilds required)
  - npm `6.x -> 11.x` (lockfile v1 -> v2/v3 regeneration)
- **CLI Entrypoint:** `nexus recommend <dir> --from 14 --to 24` and `nexus upgrade <dir> --from 14 --to 24`
