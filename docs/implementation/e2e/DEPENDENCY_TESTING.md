# Dependency & Lockfile Testing

**Test Suite:** `test/e2e-deps-security-perf.test.ts`

## Covered Scenarios

- **Monorepo Workspaces:** `monorepo-workspaces` fixture with root `workspaces`, `pnpm-workspace.yaml`, `package-lock.json` v3, internal workspace package `@e2e/shared-lib`, and restrictive `engines` (`legacy-engine-pkg` -> `breakingChangeRisk: 'high'`).
- **Native Modules:** `nestjs-worker-app` fixture verifies `bcrypt` is flagged with `nativeAddonRisk`.
- **Lockfiles & Missing Metadata:** Tests `yarn.lock`, `optionalDependencies`, `peerDependencies`, and packages without registry metadata without silently recommending incompatible versions.
