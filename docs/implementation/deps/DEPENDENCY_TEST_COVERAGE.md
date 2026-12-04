# Dependency Test Coverage (`DEPENDENCY_TEST_COVERAGE.md`)

New test suite: [test/ecosystem-deps-intel.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/ecosystem-deps-intel.test.ts) (alongside `test/phase3-deps-accuracy.test.ts`, `test/deps-framework-engine.test.ts`, `test/sdk-deps-intel.test.ts`):
- Per-Node `14..24` compatibility matrix (`>=14 <=20` -> `verified-compatible` on 18/20, `incompatible` on 22/24).
- Transitive `introducedByPaths` (`['express', 'legacy-trans']`).
- `RegistryMetadataProvider` picking `2.1.0` over `latest` `3.0.0` (`>=24`).
- `validateRegistryUrl` refusing `http://` and embedded credentials.
- `pnpm-lock.yaml` v9, malformed `package.json`, and CLI `nexus deps-ecosystem --json`.
