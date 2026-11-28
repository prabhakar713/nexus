# Migration runbook: one banking microservice, Node.js 18 to 24

Use this when asked to run a migration on a real service repository. It is executed by an agent with a person approving every gate.
Evidence labels: **V** verified on an official page on 27 Nov 2026; **S** second-hand, confirm before relying on it; **O** open.
Nothing here has been run against a real service yet.

## 0. Rules for the agent
- Work in a clean branch or a separate git worktree of the service. Never overwrite uncommitted work.
- Discovery is read-only. Change nothing until the baseline is recorded.
- No secrets, customer data, account numbers, keys or `.env` files in any command, log, prompt or report.
- Do not change business logic to make a build pass. Amounts, rounding, authorization, transaction ordering and idempotency need domain-owner approval.
- Do not run `npm update`, `npm audit fix`, or anything on a production host. Do not deploy.
- Record every command, exit code and result in an evidence directory OUTSIDE the repository (`../node24-migration-evidence/phase-NN`).
- A stage that did not run is "not run", never "passed". Stop at every GATE and ask a person.

## 1. Phase 0: Approvals (GATE: service owner, security, legal)
Record written decisions before any work:
1. Change ticket with named approvers: service owner, domain owner, security, QA, operations.
2. **Target version.** The service may be on Node 14, 15, 16, 17, 18, 19, 20, 21, 22, or 23 (including 14, 16, 18, 20 and 22). The supported product target is Node 24. `nexus plan` evaluates every major between that source and 24. Node 24 (Maintenance LTS since 20 Oct 2026, security fixes to 30 Apr 2028) or Node 26 (Active LTS since 28 Oct 2026, to 30 Apr 2029) remain the release-choice context. Node 18 and 20 are end of life, Node 22 ends 30 Apr 2027. (nodejs.org shows v26 as latest LTS: V; the dates are from third-party summaries: S.)
3. **Moderne licence** for private repositories and what data the CLI sends (O, see OPEN-ITEMS 1). The CLI is free only for open-source repositories (V).
4. Approved Claude deployment and data-handling terms; list what may never be sent.
5. Approval to run official `@nodejs` codemods (npx downloads code at run time) or an internal mirror.
6. Sandbox for build and test: synthetic or masked data only, no production network paths.
7. Approved npm registry, Node distribution source, install-script policy.

## 2. Phase 1: Discovery (read-only)
```
pwd
git rev-parse --show-toplevel
git status
git branch --show-current
git log -5 --oneline
uname -a
node --version
npm --version
node -p "JSON.stringify(process.versions, null, 2)"
```
Then run NEXUS from its own checkout (Node >= 22.12), pointing at the service:
```
node dist/cli/index.js scan   <serviceDir>   > ../node24-migration-evidence/phase-01/scan.json
node dist/cli/index.js detect <serviceDir>   > ../node24-migration-evidence/phase-01/detect.json
node dist/cli/index.js plan --from 18 --to 24 > ../node24-migration-evidence/phase-01/plan.json
```
Also record: CI definition, how Node is installed on build agents and hosts, `NODE_OPTIONS` and loader flags, proxy settings (names only, never values), APM and tracing agents, FIPS usage.
GATE: share a redacted summary with the service owner.

## 3. Phase 2: Architecture map
Entry points, routes, middleware, business flows, database and pool lifecycle, messaging (retry, dead-letter, idempotency), every outbound TLS connection, request-context use (AsyncLocalStorage), locale and number formatting, graceful-shutdown order. Never collect real payloads.

## 4. Phase 3: Hosts (read-only, authorised access only) and the OS gate
Collect: OS and release, **glibc version** (`ldd --version`), CPU architecture, how Node is installed, process manager (PM2, systemd), service account, whether nvm is used under the service, load-balancer idle timeout, rollback artifact.
- Official Node 24 Linux binaries need glibc 2.28 or newer (V). Amazon Linux 2 has glibc 2.26 and reached end of life on 30 Jun 2026 (V).
- **Any host below glibc 2.28 is a Critical finding.** Plan an OS upgrade (for example Amazon Linux 2023, glibc 2.34, which AWS documents for Node 22 and 24: V) as a separate tested change, not bundled with the Node upgrade.
- Do not combine the Node upgrade with an architecture change (x86_64 to ARM64).
- Do not change a shared global Node installation. Use a service-specific runtime path or a separate host.
GATE: operations signs off each host as supported, needs OS upgrade, or needs a separate host.

## 5. Phase 4: Dependencies and supply chain
```
npm ci
npm ls --depth=0
npm ls --all --json > dependency-tree.json
npm outdated
npm audit --json > npm-audit.json
npm explain <package>
npm view <package> engines
```
(`nexus deps` after task T04.) Per package: current and candidate version, Node 24 support evidence, native status, security status, decision. Never use `npm update` as a strategy.
Watchlist (treat as high risk until proven): Oracle, DB2, SQL Server and PostgreSQL drivers; IBM MQ and native Kafka clients; PKCS#11 and HSM bindings; `node-forge`; JOSE and JWT libraries; SAML and XML-signature libraries; SOAP clients; `ssh2` and SFTP; gRPC; bcrypt, sharp, canvas, sqlite3 and other node-gyp or prebuilt packages; APM agents (Datadog, New Relic, Dynatrace, AppDynamics, OpenTelemetry); TypeScript, `@types/node`, Jest or ts-jest, ts-node, Babel, bundlers.
Judge each by evidence, not name. Example: node-oracledb 6.x defaults to Thin mode (pure JavaScript), so native binaries matter only if Thick mode is enabled (S).
Controls: SBOM before and after; verify the Node binary checksum and signature; `npm ci` from the lockfile only; decide `--ignore-scripts` policy with an allowlist; check the registry supports the bulk advisory endpoint `npm audit` uses with npm 11 (V).

## 6. Phase 5: Compatibility assessment and step test
Evaluate every major between the service's Node and 24. A service on 18 evaluates 19 through 24. A service on 14 or 16 also evaluates 15, 16 and 17, including the OpenSSL 3.0 change in 17. Add 26 only when it is a candidate. Run the test suite on the service's current Node (baseline) and on 24, using containers or a version manager:
```
node --version
npm ci
npm test
NODE_OPTIONS=--trace-warnings npm test
NODE_OPTIONS=--throw-deprecation npm test
NODE_OPTIONS=--pending-deprecation npm test
```
Record which warnings come from service code and which from dependencies. Add a test for each applicable item below.

### Verified behaviour changes (use `data/knowledge-base.json` as the machine-readable source)
| Change | Since | Evidence | What to test |
|---|---|---|---|
| HTTP global agents use keep-alive by default | 19 | V | Partner calls: ECONNRESET, socket hang up; align timeouts with load balancers |
| `server.close()` closes idle connections | 19 | V | Graceful shutdown with idle and in-flight connections |
| autoSelectFamily on by default (IPv4 and IPv6 attempts) | 20 | S | Every outbound connection; AggregateError |
| Host header required by default on HTTP server | 20 | S | Health checks and internal callers |
| Default stream highWaterMark 16 KiB to 64 KiB | 22 | S | Memory under load in file and batch code |
| Import assertions removed (`with` required) | 22 | V | JSON imports in ES modules |
| `crypto.createCipher` and `createDecipher` removed | 22 | V | Security and domain decision; old ciphertext cannot be read by naive replacements |
| `require()` of ES modules on by default | 22 | S | Startup, loaders, mixed CJS and ESM |
| `process.assert` removed | 23 | V | Replace with node:assert |
| OpenSSL 3.5, security level 2: RSA, DSA and DH under 2048 bits and ECC under 224 bits rejected | 24 | V | Inventory every certificate and key (partner, mTLS, JWT signing, test certificates); reissue weak keys; lowering the level is a security decision |
| AsyncLocalStorage uses AsyncContextFrame | 24 | V | Correlation IDs, APM tracing, request context |
| Runtime deprecation warnings: `url.parse`, `SlowBuffer`; deprecated `fs.F_OK` style constants | 24 | V | Run with warning flags; fix in code and note dependency sources |
| Removed: `tls.createSecurePair`, `OutgoingMessage._headers`, `fs.truncate` with a file descriptor, `dirent.path` | 24 | V | Search code and dependencies |
| undici 7 powers `fetch()` | 24 | V | Every use of global fetch and streams |
| npm 11 ships with Node 24; needs Node 20.17+ on the 20 line or 22.9+; `--ignore-scripts` also covers `prepare`; no fallback audit endpoint | 24 | V | CI on both toolchains; registry support; script policy |
| Native addon ABI changes each major | each | V | Rebuild or fetch prebuilt binaries for target Node, OS, CPU |
| ICU updates each major; locale formatting can change | each | V | Never compare `toLocaleString` to fixed strings; test statements and exports |
| Jan 2026 security release: async_hooks plus stack exhaustion can exit with code 7; fix not backported to Node 18 | 2026 | V | Test deeply nested payloads; never rely on catching stack overflow |
The Node.js migration guide covers only part of the changes (V). Treat it as a starting point.

## 7. Phase 6: Baseline on Node 18 (before any change)
Run the service's own `lint`, `test` and `build` (only those that exist; record missing ones as "not run"). Capture command, environment, time, exit code, logs, latency (p50, p95, p99), throughput, error rate, CPU, memory, event-loop delay, pool and socket counts under a documented load profile. Synthetic or masked data only.
Scenarios: authentication; account enquiry; payment initiation; fund transfer (atomic debit and credit); idempotency; concurrency and ledger invariants; database rollback; messaging retries, acknowledgements, dead letters, ordering; graceful shutdown; external integrations (timeout, retry, TLS); statement and export formatting.
If baseline tests are weak or missing, adding tests on Node 18 is the first migration task.
GATE: QA approves the baseline.

## 8. Phase 7: Tool spike (time-boxed; the plan must not depend on any one tool)
Run in a disposable worktree. Compare coverage on the same findings:
1. **NEXUS** recipes (`nexus recipes`, `nexus run <dir> --recipe ...`).
2. **Official @nodejs codemods** (`npx codemod run @nodejs/<name>`; syntax differs on two official pages, confirm for the installed version: V). Known names include `import-assertions-to-attributes`, `crypto-createcipheriv-migration` (do not apply blindly), `dirent-path-to-parent-path`, `fs-access-mode-constants`, `fs-truncate-fd-deprecation`, `process-assert-to-node-assert`, `tls-create-secure-pair-to-tls-socket`, `crypto-rsa-pss-update`. Only in the sandbox, pinned version, every diff reviewed.
3. **OpenRewrite via Moderne CLI**, only after Phase 0 licence approval. Recipe `org.openrewrite.node.migrate.upgrade-node-24` runs 32 API recipes (22 auto-fix, 10 find-only) plus 3 version-file recipes (`engines.node`, `.nvmrc`/`.node-version`, GitHub Actions `setup-node`) per the research in `research/openrewrite-moderne.md` (not re-run here), and does not touch dependencies, TLS, CI, servers or behaviour. `mod run` does not change the working tree; apply with `mod git apply . --last-recipe-run` (V). Never run `mod publish`.
```
git worktree add ../orw-spike -b spike/openrewrite-node24
cd ../orw-spike && npm ci
mod --version && mod doctor
mod config recipes npm install @openrewrite/recipes-nodejs
mod config recipes list
mod build .
mod run . --recipe org.openrewrite.node.migrate.upgrade-node-24
mod git apply . --last-recipe-run
git diff
```
Confirm exact syntax with `mod run --help` for the pinned version. Spike report: licence status, tools and versions, coverage table (finding to covered, custom or manual), diff summary, test results, recommendation.

## 9. Phases 8 to 12: Strategy, configuration, code, dependencies, agent fixes
- Give every finding one lane: existing tool, custom recipe, dependency upgrade, manual or agent-assisted, environment.
- Configuration: update the runtime declaration only after assessment. Keep CI building on **both** Node 18 and the target until the rollback window closes. Update `@types/node` to the target major. Do not change TypeScript `target`, `module` or `moduleResolution`, and do not change the TypeScript major version, as part of this migration.
- Source code: record old API, replacement, semantics, call sites, tests. Text search does not prove equivalence.
- Dependencies: upgrade in small groups (toolchain, test tools, HTTP stack, drivers, crypto and identity, observability); read changelogs; check peers, engines and native support; regenerate the lockfile with the approved npm and registry; review the full lockfile diff; test after each group; note which groups make the artifact unrunnable on Node 18 (affects rollback).
- GATE: engineers review every diff; domain owner approves anything near money logic; security approves crypto, TLS and dependency changes.

## 10. Phases 13 to 15: Validate on the target
Clean install, lint, test, build on the target Node; startup, readiness, liveness, configuration, database and broker connectivity, TLS to every integration, APM agent start, graceful shutdown.
Banking regression with synthetic data, comparing Node 18 and the target for the same inputs; validate ledger invariants, not just status codes.
Performance and security: same load profile as the baseline; `npm audit`, approved SCA and SAST; TLS handshake to every partner endpoint; deeply nested payload test; soak test for leaks.
GATE: QA, security and performance owners approve against thresholds agreed in advance.

## 11. Phases 16 and 17: Servers, rollout, rollback
- Apply the Phase 3 OS decision first. Install the target Node in a service-specific path or on a separate instance. Confirm the service account finds the right Node (version managers often fail under systemd). Check load-balancer idle timeout against Node keep-alive and header timeouts.
- Stages: development, QA, UAT, pre-production (deployment and rollback rehearsal), canary, progressive rollout, completion. Traffic percentages and durations are set by the service owner, never by an agent.
- **Rollback restores a pair: the previous artifact and the Node 18 runtime it was built for.** A Node 24 artifact cannot be assumed to run on Node 18. Keep both, and the process-manager config. Define triggers, who may invoke them, database and message compatibility, traffic switching and success checks. Do not remove Node 18 until every application and rollback need is assessed.

## 12. Phase 18: Certification (GATE: service owner)
Evidence: change ticket and approvals; runtime and deployment configuration; OS, glibc and host verification; dependency register, lockfile and SBOM before and after; reviewed diffs; CI results on both versions; banking regression sign-off; security results and exception register; performance comparison; rehearsed rollback; agent activity log.

## 13. Finding register fields
`id` (MIG-001), `category`, `evidence` (file and line, package metadata, official source), `severity`, `businessImpact`, `lane`, `proposedChange`, `validation`, `rollbackImpact`, `owner`, `approver`, `status` (open, in progress, blocked, verified, accepted risk).
