# Migration Path Planning

Implemented in `src/upgrade/hops.ts` (`buildHops`) and `src/intelligence/path-planner.ts` (`compareMigrationPaths`), exposed via `nexus path-plan <projectDir>`.

## Decision Criteria
- **Sequential (LTS hops):** Recommended when `fromMajor <= 16` (crossing OpenSSL 3), when V8-ABI native modules require rebuilds, or when critical compatibility/peer conflicts exist.
- **Direct (jump):** Recommended for clean Node 18/20/22 services with zero critical findings and zero V8-ABI rebuilds to minimize validation overhead.
