# Implementation Changelog (`IMPLEMENTATION_CHANGELOG.md`)

## Feature Branch: `feat/next-gen-scanner-compat`

### Added
- `src/compat/rule-registry.ts`: `CompatibilityRuleV2`, `CompatRuleRegistry`, `createDefaultCompatRegistry()`, `DEFAULT_COMPAT_REGISTRY`.
- `src/compat/engine-v2.ts`: `analyzeCompatibilityV2()`, `CompatibilityReportV2`, `IntelligentFinding`.
- `src/recipes/util-log-to-console-log.ts`: Opt-in `v22-to-v24` recipe (`DEP0059` / `NX-R008`).
- `src/recipes/fs-rmdir-recursive.ts`: Opt-in `v22-to-v24` recipe (`DEP0147` / `NX-R014`).
- `test/next-gen-scanner-compat.test.ts` & `test/v24-optin-recipes.test.ts`.

### Modified
- `src/scanner/index.ts`: Added `ScanOptions` (`excludeGlobs`, `signal`), `serverless.yml` runtime detection, `lstat`-only `.npmrc` presence, `line` tracking, `versionConflicts`, and `sourceStats`.
- `src/core/lockfile.ts` & `src/core/dep-graph.ts`: Added `pnpm-lock.yaml` v9 `snapshots` dependency merging and multi-PM `findWhyPaths()` (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`).
- `src/commands/project-plan.ts`: Parameterized `targetMajor` on `planProject` / `planFromMajor`.
- `src/sdk/index.ts` & `src/cli/register-compat.ts`: Exported v2 engine/registry and added `nexus compat scan --v2 [--type-aware]`.
- `package-lock.json`: Synced version `0.2.4` -> `1.2.0`.
- `README.md`: Updated test file count (`248 / 248`).

### Dependencies Introduced
- **None** (0 new npm packages installed; reused existing `ts-morph`, `semver`, `fast-glob`, `yaml`, `zod`).
