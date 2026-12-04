# Nexus Dependency Intelligence Engine (Part 6)

---

## 1. Lessons from `renovate`, `npm-check-updates`, and `dependency-cruiser`
- **`renovate`:** Multi-PM lockfile parsing (`@yarnpkg/parsers`, `@pnpm/parse-overrides`), `matchVersionCompatibility`, `minimumReleaseAge`, Merge Confidence, and OSV vulnerability checks.
- **`npm-check-updates`:** Streamed `corgi` packuments (`@streamparser/json`), `satisfiesMinNodeVersion` (`engines.node`), `satisfiesCooldownPeriod`, peer conflict iteration (`checkIfInPeerViolation`), and `--doctor` test bisection.
- **`dependency-cruiser`:** Transitive graph construction, Tarjan SCC cycle detection, and `allowed`/`forbidden` dependency rules.

---

## 2. Complete Dependency Graph & Classification (`src/core/lockfile.ts`, `src/deps/`)

Nexus identifies and classifies all 10 required dimensions:
1. **Direct (`dependencies`), Dev (`devDependencies`), Peer (`peerDependencies`), Optional (`optionalDependencies`):** Parsed from `package.json` and root importer in `package-lock.json` / `pnpm-lock.yaml` / `yarn.lock`.
2. **Transitive dependencies:** Extracted by `readLockfile()` (`src/core/lockfile.ts`), traversed by `findWhyPaths()` (`src/core/dep-graph.ts`, now supporting npm, yarn, and pnpm v9 `snapshots`), and indexed by `buildDependencyGraph()` (`src/deps/graph.ts`).
3. **Abandoned / Deprecated packages:** Flagged via `deprecated` metadata in lockfiles/DB + `inspectPackageJsonHygiene()` (`src/detect/package-json-hygiene.ts`) + `data/dependency-compat.json`.
4. **Native bindings:** `NATIVE_HINTS` (51 packages in `src/scanner/index.ts`) + `hasInstallScript` / `gypfile` + `classifyNativeModules()` (`src/deps/native.ts` distinguishing `N-API` vs `NAN`/V8 C++).
5. **Engine restrictions & Node incompatibility:** `semver.intersects(pkg.enginesNode, '>=targetMajor')` + `data/dependency-compat.json` + `src/leap/check.ts`.
6. **Packages requiring major upgrades:** `analyzeDependencyIntelligence()` (`src/deps/intelligence.ts`) buckets (`blocking`, `upgradeRequired`, `replacementRequired`, `breakingChanges`, `noCompatibleTarget`).

---

## 3. Determining True Compatibility (Beyond "Recommend Latest")

Recommending `latest` blindly breaks applications (e.g., ESM-only majors, dropped Node versions, or peer mismatches). Nexus determines *actual compatibility* using a 5-gate filter:
1. **`engines.node` Gate:** Candidate version must satisfy `semver.intersects(engines.node, targetRange)`.
2. **Peer Dependency Closure Gate:** Must not introduce `peerConflicts` with sibling direct dependencies (iterative check inspired by `ncu`'s `checkIfInPeerViolation`).
3. **ABI / OS / libc Gate:** Native addons must support target Node ABI + host `os`/`cpu`/`libc` (`glibc` vs `musl`).
4. **Release-Age & Deprecation Gate:** Prefer non-deprecated releases past a configurable cooldown window (preventing zero-day/unbaked releases).
5. **Empirical Evidence Gate:** Cross-check against `data/dependency-compat.json` `empiricalTests` (and validate via `runValidationPipeline()` / `--doctor` bisection in an isolated sandbox).
