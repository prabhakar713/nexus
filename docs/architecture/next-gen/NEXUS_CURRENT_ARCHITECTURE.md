# Nexus Current Architecture (Part 1 & Part 9 Diagram 1)

> **Verification:** Every file path, module, function, and execution path below is verified directly against `/Users/BOSS/Downloads/NBD-X/nexus/src/` and `vscode-extension/`.

---

## 1. Current Application Architecture (15-Component Inventory)

1. **Application Entry & Surfaces:**
   - **CLI:** `src/cli/index.ts` (fast `--version` short-circuit) lazily imports `src/cli/program.ts` (`commander@^15.1.0`, registering 30+ command modules `register-*.ts`).
   - **SDK & API:** `src/sdk/index.ts`, `src/api/index.ts` (`createMigrationEngine`), `src/api/server.ts` (auth-required HTTP server), `src/api/dashboard.ts` (Web UI), `src/commands/mcp.ts` (MCP server).
2. **Repository Scanning Flow:** `src/scanner/index.ts` (`scanProject(rootDir)`, `k8sNodePins()`, `NATIVE_HINTS` 51 pkgs, `NOT_SCANNED`) collects `package.json`, `.nvmrc`, `.node-version`, `.tool-versions`, `Dockerfile*`, `docker-compose*.yml`, K8s/Helm YAML (`K8S_GLOB`), CI (`.github/workflows`, `Jenkinsfile*`, `.gitlab-ci.yml`), PM2/systemd, and lockfiles.
3. **File Discovery Mechanism:** `src/core/files.ts` (`listSourceFiles`, `readSourceFile`) using `fast-glob@^3.3.3`, skipping symlinks, `node_modules`, and files `> MAX_FILE_BYTES` (2 MiB); `src/core/detect-cached.ts` (`detectInDirCached`) wires `FileSystemDetectCache` (`tmpdir`) and `parallelAstRunner` (`src/core/ast-pool.ts`).
4. **Node.js Version Detection:** `src/core/node-version.ts` (`resolveDeclared(raw)` -> `plain-major` | `range` | `unusual`), `src/core/node-runtime.ts` (`captureNodeRuntime()`), `src/core/runtime-map.ts` (`buildRuntimeMap`), `src/commands/project-plan.ts` (`planProject` takes `Math.min(...majors)`).
5. **`package.json` Analysis:** `src/scanner/index.ts` (engines, scripts, workspaces, `@types/node`, frameworks, native hints), `src/detect/package-json-hygiene.ts` (`inspectPackageJsonHygiene` for redundant deps & 6 EOL pkgs), `src/detect/t38-config-rules.ts` (`NX-R052` 6 tooling thresholds).
6. **Dependency Identification:** `src/core/lockfile.ts` (`readLockfile` supporting `package-lock.json` v1/v2/v3, `yarn.lock` v1/Berry, `pnpm-lock.yaml` incl. v9 `snapshots`), `src/core/dep-graph.ts` (`findWhyPaths` BFS depth 6, `findUnusedDirectDeps`), `src/deps/graph.ts` (`buildDependencyGraph`), `src/deps/native.ts` (`classifyNativeModules`), `src/deps/intelligence.ts` (`analyzeDependencyIntelligence`).
7. **Compatibility Checking:** `src/core/dependency-compat.ts` (`loadCompat`, SHA-256 pinned `data/dependency-compat.json` with 200 pkgs: 91 `ok`, 102 `unknown`, 1 `verified-empirical`), `src/leap/check.ts` (`analyseLeap`), `src/compat/knowledge-engine.ts`.
8. **Breaking-Change Detection:** `src/detect/index.ts` (`analyseSourceFile`, `detectInDir`), `src/detect/rules.ts` + `t38-rules.ts` (**65** `ALL_RULES`), `extra.ts`, `t38-checks.ts`, `config-rules.ts` (15 CLI/OpenSSL/config checks), `t38-config-rules.ts`.
9. **Rule Matching:** `src/core/project.ts` (`newAnalysisProject` `ts-morph` with `skipLoadingLibFiles: true`), `src/core/binding.ts` (`resolveExpression`, `findUnproven`), `src/recipes/bind.ts` (`moduleRefOf`), `src/detect/type-aware.ts` (`applyTypeAwarePass` for 5 rules), `src/detect/validate.ts`.
10. **Recommendation Generation:** `src/kb/index.ts` (`loadKnowledgeBase` 121 entries, `loadKbDetails` 86 entries, `planMigration`), `src/commands/project-plan.ts` (`planProject`, `planFromMajor`), `src/commands/explain.ts`, `src/recipes/suggest/index.ts` (**12** `nexus.suggest.*` items).
11. **Migration Suggestion & Recipe Execution:** `src/recipes/index.ts` (**25** core recipes), `src/recipes/config/index.ts` (**8** config recipes), `src/recipes/all.ts` (`OPT_IN_RECIPES` + `OPT_IN_CONFIG_RECIPES`), `src/core/runner.ts` (`analyseTree`, `writeChanged`, `SiteBuilder` in `src/core/edit.ts`), `src/core/apply.ts` (`applyPlan`), `src/upgrade/engine.ts` & `hops.ts`.
12. **Validation Mechanism:** `src/healing/validation-pipeline.ts` (`runValidationPipeline` 8 stages, `executeScripts` defaults `false`), `src/commands/validate.ts` (`scriptEnv` token-stripped env), `src/runtime/verifier.ts` (`verifyRuntimeExecution` + `probe.cjs`), `src/runtime/regression.ts` (`compareRuntimeBaselines`), `src/baseline/check.ts` & `compare.ts`, `src/core/write-journal.ts`, `src/enterprise/rollback.ts` (`createRollbackManifest`, `executeRollback`).
13. **Reporting Mechanism:** `src/commands/report.ts` (`buildReport`), `src/core/sarif.ts` (SARIF 2.1.0 + JUnit), `src/core/html-report.ts` (`renderFullHtml`, `renderCompareHtml`), `service-report.ts`, `fleet-html.ts`, `prethink-export.ts`, `devcenter-scorecard.ts`.
14. **CLI & UI Integration:** `src/cli/program.ts` -> `src/api/server.ts` -> `src/api/dashboard.ts` + `src/commands/mcp.ts`.
15. **Existing Extension Architecture:**
    - **VS Code Extension:** `vscode-extension/extension.js` + `vscode-extension/lib/cli-runner.js` (`resolveCliPath`, `runNexus` invoking bundled CLI).
    - **Browser Extension:** `browser-extension/` (MV3 client talking to `src/api/server.ts`).
    - **Plugin Host:** `src/plugins/manager.ts` (`PluginManager` Zod-validated `.nexus/plugins.json` + allowlist) & `src/plugins/extension-host.ts`.

---

## 2. Current Architecture Diagram (Part 9 Diagram 1)

```mermaid
flowchart TD
  CLI["CLI (src/cli/index.ts -> program.ts)"] --> Core
  SDK["SDK / API (src/sdk/index.ts, api/server.ts)"] --> Core
  VSC["VS Code & Browser Extensions"] --> CLI
  VSC --> SDK

  subgraph Core["Current Nexus Engine (src/)"]
    Scan["Scanner (src/scanner/index.ts)"]
    Detect["Detect (src/detect/index.ts, 65 rules, per-file ts-morph)"]
    Deps["Lockfile & Compat (lockfile.ts, dep-graph.ts, 200-pkg JSON)"]
    KB["KB & Plan (src/kb/index.ts, TARGET_MAJOR = 24)"]
    Recipes["Recipes & Runner (25 core + opt-in, SiteBuilder)"]
    Valid["Validation & Rollback (validation-pipeline.ts, verifier.ts, enterprise/rollback.ts)"]
    Report["Reporting (report.ts, sarif.ts, html-report.ts)"]
  end

  Core --> Data["Static Data (knowledge-base.json, dependency-compat.json)"]
```
