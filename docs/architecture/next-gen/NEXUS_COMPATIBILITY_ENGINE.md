# Nexus Compatibility Intelligence Engine (Part 3)

---

## 1. Current vs. Proposed Architecture

| Aspect | Current (`src/kb/`, `src/core/dependency-compat.ts`, `src/detect/`) | Proposed Next-Gen Engine |
|---|---|---|
| **Target Version** | `TARGET_MAJOR = 24` hardcoded in `src/core/target.ts` | Parameterized `fromMajor -> toMajor` across `14 -> 16 -> 18 -> 20 -> 22 -> 24` (+ `26`), evaluating every intermediate hop |
| **Compatibility Domains** | Code rules (`65`) + `config-rules` (`15`) + `200` pkg records (`102 unknown`) | 7 distinct domains: **Runtime**, **API**, **Dependency**, **Native Module**, **OS/libc**, **Build Tool**, **Container/IaC** |
| **Evidence Separation** | `verified` vs `second-hand` in KB; `1/200` `verified-empirical` in dep DB | Explicit separation of `documented`, `registry-metadata`, and `empirical-verified` (with exact Node version tested) |

---

## 2. Structured Compatibility Rule Schema

Every compatibility rule in the unified registry (`CompatibilityRuleV2`) carries all 12 required attributes:

```ts
export interface CompatibilityRuleV2 {
  ruleId: string;                    // e.g., "NX-R008"
  sourceMajor: number;               // e.g., 14 (minimum applicable source)
  targetMajor: number;               // e.g., 24 (major where break/removal occurs)
  domain: 'runtime' | 'api' | 'dependency' | 'native' | 'os' | 'build-tool' | 'container';
  affectedTarget: string;            // e.g., "node:util#log" or "sharp@<0.33"
  detectionPattern: {
    strategy: 'ast' | 'semantic' | 'config-yaml' | 'config-json' | 'lockfile' | 'regex';
    match: Record<string, unknown>;
  };
  severity: 'error' | 'warning' | 'info' | 'verify';
  evidence: {
    level: 'empirical-verified' | 'documented' | 'registry-metadata';
    testedNodeVersions?: string[];
    deprecationCode?: string;        // e.g., "DEP0059"
  };
  recommendedAction: string;
  autoFixAvailable: boolean;
  recipeId?: string;
  confidenceScore: number;           // 0.0..1.0 (mapped to SAFE >= 0.9, REVIEW >= 0.5, UNPROVEN < 0.5)
  validationRequirements: Array<'reparse' | 'typecheck' | 'unit-tests' | 'runtime-smoke' | 'native-build'>;
  documentationUrl: string;
}
```

---

## 3. Domain Coverage Breakdown

1. **Runtime Compatibility:** CLI flags (`--openssl-legacy-provider`, exit code 9 `NX-R056`), TLS/OpenSSL 3 defaults, DNS IPv4/IPv6 ordering (`NX-R042`), `http.Server.requestTimeout` (`NX-R055`).
2. **API Compatibility:** All 65 `ALL_RULES` (`util.is*`, `fs.F_OK`, `fs.rmdir`, `fs.truncate(fd)`, `tls.createSecurePair`, `crypto.createCipher`, `url.parse`, `process.mainModule`, etc.).
3. **Dependency Compatibility:** `data/dependency-compat.json` expanded via offline CI packument indexer + `engines.node` intersection (`semver.intersects`).
4. **Native Module Compatibility:** `src/deps/native.ts` + `NATIVE_HINTS` (51 packages) classifying `N-API` (ABI-stable) vs `NAN` / raw V8 C++ addons (rebuild/break risk on every major) + `node-gyp` Python/C++ toolchain requirements.
5. **Operating-System Compatibility:** `src/core/node-runtime.ts` (`os`, `cpu`, `libc` `glibc` vs `musl` Alpine) cross-checked against `os`/`cpu` arrays in `LockPackage`.
6. **Build-Tool Compatibility:** `NX-R052` (`jest`, `ts-jest`, `ts-node`, `mocha`, `webpack`, `webpack-cli`), TypeScript `moduleResolution`, ESLint/SWC/esbuild Node engine pins.
7. **Container Compatibility:** `Dockerfile*` base images (`node:14-alpine` -> `node:24-bookworm-slim`), `docker-compose.yml`, K8s/Helm `values*.yaml` EOL tags, Terraform/Serverless runtime pins.

---

## 4. Rule Maintenance & Release Lifecycle

1. **Upstream Sync:** Maintain a CI-scheduled script (`scripts/sync-node-deprecations.mjs`) diffing Node.js `doc/api/deprecations.md` and `nodejs/userland-migrations` recipes against `data/knowledge-base.json` and `ALL_RULES`.
2. **Packument Refresh:** Run an offline-safe CI packument indexer (`@streamparser/json` pattern from `npm-check-updates`) to update `data/dependency-compat.json` and re-sign `data/dependency-compat.sha256` (`src/core/data-pin.ts`).
3. **Empirical Verification Gate:** New rules/packages only receive `empirical-verified` after passing containerized smoke tests on actual Node `14, 16, 18, 20, 22, 24` runners.
