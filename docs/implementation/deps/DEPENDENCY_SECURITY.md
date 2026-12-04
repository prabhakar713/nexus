# Dependency Security (`DEPENDENCY_SECURITY.md`)

- **Offline-by-Design Default:** Zero network calls unless an explicit `RegistryMetadataProvider` is passed.
- **Registry Guard (`validateRegistryUrl`, `createHttpsRegistryProvider`):** Refuses non-`https:` protocols, refuses URLs with embedded credentials, enforces request timeouts, retries with rate-limiting (`minIntervalMs`), and caches responses in memory.
- **Script & Secret Safety:** Never reads `.npmrc` secrets and recommends `--ignore-scripts` for lockfile regeneration.
