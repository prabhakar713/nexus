<div align="center">

# NEXUS

**Offline-First, Zero-Egress Node.js Migration Platform (`Node 14–23` → `Node 24`)**

*Inspects microservices · Diagnoses compatibility & ABI risk · Applies provably safe AST rewrites · Verifies runtime behavior · Coordinates multi-repo fleets*

![Node >=22.12](https://img.shields.io/badge/NEXUS%20Runtime-Node%20%3E%3D22.12-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Target Node 24](https://img.shields.io/badge/Target-Node%2024%20LTS-00ADD8?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Zero Egress](https://img.shields.io/badge/Network-100%25%20Offline%20%2F%20Air--Gapped-0EA5E9?style=for-the-badge)
![Tests](https://img.shields.io/badge/Vitest-242%2F242%20Files%20%7C%204%2C238%20Passed-10B981?style=for-the-badge)

[Architecture](#architecture) · [Why NEXUS](#why-nexus) · [Quickstart](#how-to-use-nexus) · [VS Code Workbench](#2-vs-code-extension-vscode-extension) · [Comparison](#how-nexus-compares) · [CLI Reference](#cli-command-reference) · [Safety Model](#safety-model)

<br/>

![NEXUS architecture: Developer and CI (VS Code v2, Claude and MCP, Service/Fleet) on the left, the NEXUS engine (scan & detect, diagnose & deps, plan, run --type-aware, runtime-verify, control-plane) in the centre, Evidence (audit log, HTML & SBOM, SHA-256 rollback) on the right, and the path from Node 14 to Node 24 along the bottom](docs/images/nexus-architecture.jpg)

</div>

---

## Why NEXUS?

Most codemod tools rewrite syntax blindly and stop at "it compiles." **NEXUS** is engineered for regulated enterprise and banking Node.js microservices where silent behavioral drift, native ABI breaks, or source leakage are unacceptable:

| Pillar | What NEXUS Guarantees |
|---|---|
| **100% Air-Gapped & Zero-Egress** | Runs locally on developer machines and CI. Reads offline LEAP catalogs & `package-lock.json` — never uploads source, never queries public registries, never reads `.npmrc`. |
| **Confidence-Gated AST Engine** | Uses `ts-morph` + `--type-aware` `TypeChecker` across **65 detect rules** and **25 code + 8 config + 4 composite recipes**. Only `SAFE` bindings are rewritten; `REVIEW` and `UNPROVEN` sites never mutate silently. |
| **Beyond Syntax: Runtime & ABI** | Checks `N-API` vs `V8 ABI` native addons, `Dockerfile`/K8s/CI configs, and runs `runtime-verify` on Node 24 to catch startup, rejection, TLS, and shutdown regressions. |
| **Enterprise Fleet Control Plane** | Coordinates single services or 1,000-repo ecosystems (`org`, `campaign`, `fleet`, `migrate-all`) with dependency-ordered rollouts, quality gates, CycloneDX SBOMs, and SHA-256 rollback. |

> **Verified Snapshot (4 December 2026, working tree):** `npm run build` & `npm run typecheck` exit `0` · Full `vitest` suite: **267 / 267 test files** (**4,336 passed, 33 skipped, 0 failed**) on macOS arm64, Node.js `v24.22.3`. See [docs/index.md](docs/index.md) ([browse on GitHub](https://github.com/prabhakar713/nexus/tree/main/docs)) and [docs/getting-started/quick-start.md](docs/getting-started/quick-start.md) for developer onboarding.
> Current top-level test inventory: 269 / 269 test files enumerated; this is an inventory count, not a new verification result.

### Feature Implementation Status
- **Verified & Implemented:** AST detection (`NX-R*`), `33` core recipes (`25` code + `8` config) + `3` opt-in, write-journal SHA-256 rollback, runtime verifier, HTTP Control Plane & 6-tab Web Dashboard (`nexus serve`, `--state-dir`, SSE `/api/events`), Phase 10 Version Intelligence & Recipe Factory (`coverage`, `monitor`), Phase 11 Plugin SDK & isolated child-process runner (`plugins`), Phase 12 Multi-Tenant Portfolio Intelligence (`src/portfolio/`, `/api/portfolio/*`), VS Code extension (`vscode-extension/`), and MV3 Browser Extension (`browser-extension/`).
- **Credential-Gated / Opt-In:** Live external LLM calls (`openai`, `azure-openai`, `anthropic`, `local`, `enterprise-hosted` via `NEXUS_AI_PROVIDER`) and live remote GitHub PR creation (`GitHubPrProvider` via `GITHUB_TOKEN`; deterministic offline fallbacks are verified in CI).

---

## Architecture

One developer, one service, one engine — or an entire microservice fleet via the control plane. NEXUS stays on the machine, and evidence is written outside the service repository.

```text
[Developer / CI: VS Code · CLI · MCP]
   │
   ▼
[scan, inventory & detect] ──▶ [diagnose & plan (KB + deps + risk)] ──▶ [test-gen / baseline]
                                                                                  │
   ┌──────────────────────────────────────────────────────────────────────────────┘
   ▼
[run --type-aware (dry-run -> SAFE writes)] ──▶ [runtime-verify & validate (rollback on failure)] ──▶ [HTML/JSON/MD reports outside repo]
```

A service starting on Node.js 14, 15, 16, 17, 18, 19, 20, 21, 22, or 23 does not jump blindly to **24**. `nexus plan` evaluates every major rung in between so each hop is planned, risk-scored, and resumable:

```text
[Node 14] ──▶ [Node 16] ──▶ [Node 18] ──▶ [Node 20] ──▶ [Node 22] ──▶ [Node 24 LTS]
```

<div align="center">

![The version path lighting up from Node 14 to Node 24, one major at a time](docs/images/version-path.gif)

</div>
---

## Confidence-Gated Verification Pipeline

Every finding is recorded by file and line only (never source text or secrets) and routed through strict confidence gates before any file on disk is modified:

<div align="center">

![NEXUS Confidence-Gated Migration and Verification Pipeline: AST and Config Scan branching into SAFE, REVIEW, and UNPROVEN gates, converging into Runtime and Test Gate on Node 24, and producing Verified Evidence or Auto-Rollback](docs/images/nexus-safety-pipeline.jpg)

</div>

- **SAFE:** Binding-aware (`ts-morph` + `--type-aware`) and idempotent. A recipe may rewrite this site when `--write` is passed on a clean git tree.
- **REVIEW:** Requires human judgment. NEXUS prints a proposal (`nexus suggest` / `nexus fix` / `Cmd+.`) and never writes unless explicitly accepted.
- **UNPROVEN:** Cannot be proven safe statically. Reported for audit completeness and never rewritten.
- **Verdicts (`CLEAN` · `FINDINGS` · `INCONCLUSIVE`):** If a file is skipped, a site is unproven, or coverage is incomplete, NEXUS refuses to mark the run `CLEAN`. Exit codes: `0` success, `1` findings/failed check, `2` usage/runtime error or refused write.

---

## How NEXUS Compares

From [docs/FEATURE_PARITY_MATRIX.md](docs/FEATURE_PARITY_MATRIX.md) and [docs/COMPETITIVE_CAPABILITY_ANALYSIS.md](docs/COMPETITIVE_CAPABILITY_ANALYSIS.md):

| Capability | NEXUS | OpenRewrite / Moderne | `jscodeshift` |
|---|---|---|---|
| **Parsing & Types** | `ts-morph` + `--type-aware` `TypeChecker` | `JS.*` / `J.*` Lossless Semantic Tree | `recast` syntax-only |
| **Node.js Upgrade Coverage** | **Node 14–24** (`121` KB entries, `65` rules) | Node 18–26 focus | Ad-hoc scripts |
| **Framework Codemods** | Express 5, Fastify 5 (+ `@fastify/*`), NestJS, Koa, Next.js, Jest | Express 5, Fastify 5, NestJS, Jest + broader commercial packs | Community scripts |
| **Dependencies & Native ABI** | Dep graph, `napi` vs `v8-abi`, offline LEAP, OSV, SBOM | `package.json` & `engines.node` | None |
| **Infra & Config Migration** | `Dockerfile`, Compose, K8s, PM2, systemd, Jenkins, GitHub, `.nvmrc` | `engines.node`, `.nvmrc`, GitHub `setup-node` | None |
| **Runtime & Rollback** | `runtime-verify`, `diagnose`, SHA-256 selective rollback | `mod git apply` | Manual `git` |
| **IDE & AI Agent Workflow** | VS Code Workbench v2 + `Cmd+.` + `nexus mcp` + Claude CLI | Moderne CLI / AI integrations | None |

---

## How to Use NEXUS

### 0. 30-Second Quick Start (`npm`)

```bash
# 1. Install globally (requires Node.js >= 22.12)
npm install -g enbd-nexus

# 2. Check environment & scan any Node.js project (read-only)
nexus doctor --project ./my-service
nexus scan ./my-service
nexus detect ./my-service

# 3. Preview safe AST fixes (dry-run), then apply with TypeChecker
nexus preview ./my-service --from 18 --to 24
nexus run ./my-service --from 18 --to 24 --type-aware --write

# 4. Launch the 6-tab Web Dashboard & Control-Plane API
nexus serve --state-dir .nexus-control-plane
# Open http://127.0.0.1:4310/ in your browser
```

> Or run without installing via `npx enbd-nexus <command>` (or `node dist/cli/index.js <command>` when running from a source checkout).
>
> **Developer Guarantees:** Every command is **read-only / dry-run by default**—no file is ever modified unless you explicitly pass `--write`, and `--write` requires a clean git working tree. Reports and evidence are written outside your repo.

**Common Day-1 Developer Tasks:**
```bash
# Audit security & banking/TLS/crypto risks before upgrading
nexus audit-security ./my-service

# Explain any rule or error code (e.g. NX-R001 or MIG-001)
nexus explain NX-R001

# Undo the last --write run using its SHA-256 rollback manifest
nexus rollback ./my-service
```

### 1. Full Single-Service Migration Workflow (CLI)

NEXUS itself requires **Node.js >= 22.12**. Migrated services can target any Node version from 14 to 24.

```bash
# 1. Check local toolchain & service readiness
nexus doctor --project <serviceDir>

# 2. Read-only scan, API detection, and autonomous diagnostics
nexus scan <serviceDir>
nexus detect <serviceDir>
nexus diagnose <serviceDir> --from 16 --to 24

# 3. Inspect upgrade rungs & dependency/framework plan
nexus plan --project <serviceDir>
nexus deps-plan <serviceDir> --from 16 --to 24

# 4. Generate characterization tests outside the repo before editing
nexus test-gen <serviceDir> --out /tmp/nexus-testgen

# 5. Dry-run recipes first, then apply SAFE rewrites with TypeChecker (--type-aware)
nexus run <serviceDir> --from 16 --to 24 --type-aware
nexus run <serviceDir> --from 16 --to 24 --type-aware --write

# 6. Review manual items explicitly (writes nothing unless --accept <id> is passed)
nexus suggest --project <serviceDir>

# 7. Verify runtime startup/shutdown & test suite on Node 24
nexus runtime-verify <serviceDir>/src/index.js --node $(which node) --json
nexus validate <serviceDir>

# 8. Generate offline HTML/JSON/Markdown evidence report outside the repo
nexus report <serviceDir> --from 16 --to 24 --out /tmp/nexus-report --format full-html
```

> **Guided Hop-by-Hop Alternative:** Run `nexus upgrade --project <serviceDir>` to walk one Node major hop at a time in dry-run mode, or add `--apply --execute --commit` when ready to write, test, and commit locally (never pushes).

---

### 2. VS Code Extension (`vscode-extension/`)

Install locally with `code --install-extension vscode-extension/nexus-migration-vscode-1.0.0.vsix`, then open the **NEXUS Migration** Activity Bar view to run the guided **8-step Migration Workbench** on any service (auto-discovers root or `pilot/*` / `services/*` / `packages/*` projects):

1. **Scan & Detect** — Populates **Application Code**, **Config & Infra**, and **Tests** findings with inline diagnostics and hover Knowledge Base cards.
2. **Diagnose & Risk** — Auto-detects the source Node major from `package.json` (`engines.node`), `.nvmrc`, or `.node-version`, runs `nexus diagnose`, and populates the **Diagnostics & Risk** tree section (risk score, frameworks, dependency updates, conflicts, approval gates).
3. **Generate Characterization Tests** — Runs `nexus test-gen` into a temp directory to scaffold API & export regression tests.
4. **Apply SAFE Rewrites** — Runs `nexus run --type-aware --write` across all 25 code recipes for deterministic `SAFE` sites.
5. **Run Tests on Target Node** — Opens a terminal configured with the target Node binary (`nexus.targetMajor`, default `24`) and runs `npm test`.
6. **Verify Runtime** — Runs `nexus runtime-verify` against the service entry point and reports startup time and RSS memory.
7. **Open HTML Report** — Generates and opens `full-report.html`.
8. **Rollback Manifest** — Restores files from a SHA-256 rollback manifest (`nexus rollback`).

Also includes **Build Upgrade Plan** (`nexus.plan`) and **Preview Dry-Run** (`nexus.previewDryRun`, opening a CSP-locked Webview before/after diff panel) in the Sidebar Workflow and Command Palette.

**Editor Shortcuts:**
- **`Cmd+.` (Quick Fix):** Deterministic inline fixes (`new Buffer()`, `util.isError()`, `fs.rmdir()`, `fs.exists()`, `bytesRead`, `!module.parent` → `require.main === module`, plus recipe fallback actions).
- **`Cmd+Alt+A` (Ask AI Agent):** Sends structured finding context to VS Code Chat and/or a Claude CLI terminal (`nexus.aiTarget`).
- **`Cmd+Alt+N`:** Re-runs `NEXUS: Scan & Detect`.

---

### 3. AI Coding Agents (`nexus mcp`)

Expose NEXUS read-only tools over stdio JSON-RPC 2.0 to Claude Code, Cursor, VS Code Chat, or any MCP-compatible coding agent:

```bash
nexus mcp
```

Add to `.mcp.json` or Claude/Cursor MCP settings:
```json
{
  "mcpServers": {
    "nexus": { "command": "npx", "args": ["-y", "enbd-nexus", "mcp"] }
  }
}
```

### 3b. Web Dashboard, HTTP Control-Plane & Browser Extension

Start the local operations console and REST/SSE API:

```bash
# Local (no auth)
nexus serve --state-dir .nexus-control-plane

# Protected with HMAC Bearer auth
NEXUS_AUTH_SECRET="your-32-char-secret" nexus serve --auth-env NEXUS_AUTH_SECRET --state-dir .nexus-control-plane
```

Open `http://127.0.0.1:4310/` for the **6-tab Web Dashboard** (**Overview**, **Service Analysis**, **AI Copilot**, **Portfolio & Campaigns**, **Workers/Coverage/Plugins**, **Raw JSON**) with live `/api/events` SSE updates.

- **Chrome / Edge MV3 Extension:** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `browser-extension/` (connects to `http://127.0.0.1:4310`).

---

### 4. Programmatic API, AI Intelligence, Enterprise Safety & Ecosystem Usage

#### A. Migration Engine & Dry-Run Preview

```ts
import { MigrationEngine } from 'enbd-nexus';

const engine = new MigrationEngine({ from: '18', to: '24' });
const analysis = await engine.analyze('./my-project');
const plan = await engine.buildExecutionPlan('./my-project');
const preview = await engine.preview('./my-project'); // Non-mutating before/after snippets + dep delta
const dryRun = await engine.migrate('./my-project', { dryRun: true });
const validation = await engine.validateMigration('./my-project', { executeScripts: false });
```

#### B. AI-Powered Migration Intelligence (`src/ai/`)

Deterministic recipes always run first. AI integration defaults to `'none'` (100% offline/deterministic) and can be wired to `'openai' | 'azure-openai' | 'anthropic' | 'local' | 'enterprise-hosted'` with prompt-injection sanitization, secret redaction, strict Zod output validation, and `validateTransformation()` checks:

```ts
import { createAiProvider } from 'enbd-nexus/dist/ai/provider.js';
import { understandProject } from 'enbd-nexus/dist/ai/project-understanding.js';
import { generateIntelligentFix } from 'enbd-nexus/dist/ai/fix-generator.js';
import { MultiAgentCoordinator } from 'enbd-nexus/dist/ai/agents.js';
import { runSelfCorrectionLoop } from 'enbd-nexus/dist/ai/correction-loop.js';

const provider = createAiProvider({ kind: 'none' }); // or configure enterprise transport
const understanding = await understandProject('./my-project'); // entry points, routes, middleware, DB/auth
const fix = await generateIntelligentFix(
  './my-project',
  { file: 'src/url.ts', topic: 'url.parse', preferredRecipeIds: ['nexus.url-parse'] },
  provider,
);
const agentsReport = await new MultiAgentCoordinator(provider).run('./my-project', { fromMajor: 18, toMajor: 24 });
const loopResult = await runSelfCorrectionLoop('./my-project', { fromMajor: 18, toMajor: 24, maxRetries: 2 });
```

#### C. Enterprise Autonomous Orchestration, Banking Security & Multi-Service

```ts
import { AutonomousMigrationOrchestrator } from 'enbd-nexus/dist/enterprise/autonomous.js';
import { migrateMultiService } from 'enbd-nexus/dist/enterprise/multi-service.js';
import { auditBankingSecurity } from 'enbd-nexus/dist/enterprise/banking-security.js';
import { generateCiCdTemplate } from 'enbd-nexus/dist/enterprise/cicd.js';

const orch = new AutonomousMigrationOrchestrator();
const decision = await orch.prepareDecision('./my-service', { fromMajor: 18, toMajor: 24, bankingProfile: true });
// Risky/banking writes require explicit authorization:
const execResult = await orch.execute(decision, { dryRun: false, authorizeRisky: true, authorizeBanking: true });

// Monorepo / multi-microservice wave migration with isolated per-service rollback:
const fleetResult = await migrateMultiService('./my-monorepo', { fromMajor: 18, toMajor: 24, dryRun: true, maxConcurrency: 2 });
const securityAudit = await auditBankingSecurity('./my-service'); // TLS, weak crypto, Vault, Kafka, PG, Redis
const ghWorkflow = generateCiCdTemplate('github-actions', 24);
```

#### D. Universal Ecosystem Discovery & Compatibility Matrix

```ts
import { discoverUniversalProject } from 'enbd-nexus/dist/ecosystem/universal-discovery.js';
import { analyzeBuildTooling } from 'enbd-nexus/dist/ecosystem/tooling-analyzer.js';
import { buildCompatibilityMatrix } from 'enbd-nexus/dist/ecosystem/compatibility-matrix.js';

const profile = await discoverUniversalProject('./my-project'); // npm/yarn/pnpm, ESM/CJS/mixed, monorepo/single
const tooling = analyzeBuildTooling('./my-project', 24); // tsconfig, babel, webpack, eslint, jest, vitest
const matrix = buildCompatibilityMatrix();
```

Supports `.nexusrc.json`, `nexus.config.{json,mjs,cjs,js}`, and `node-migration.config.{json,mjs,cjs,js}`. See [docs/API_REFERENCE.md](docs/API_REFERENCE.md) and [docs/CONFIGURATION_REFERENCE.md](docs/CONFIGURATION_REFERENCE.md).

---

### 5. Multi-Repo Fleet Control Plane

Coordinate migrations across dozens or hundreds of microservices in dependency order:

```bash
# Discover repos, check shared-library compatibility & contracts, and plan rollout order
nexus org init --root <workspaceRoot>
nexus org plan

# Coordinate campaigns, waves, approvals, and fleet metrics
nexus campaign status <campaignId>
nexus fleet-metrics

# Sequential single-slot fleet ledger or batch evidence collection
nexus fleet status
nexus migrate-all --config nexus.config.yaml
```

---

## Safety Model

- **Dry run by default:** `--write` requires a clean git working tree.
- **Hash-locked Plan & Apply:** `nexus run --plan-out` + `nexus apply` refuses if `git HEAD`, working tree state, file hashes, or recomputed edits changed.
- **Read-back & Auto-Rollback:** Every written file is read back, range-checked, and re-parsed; failures restore the run automatically. Persistent SHA-256 rollback manifests live in `src/enterprise/rollback.ts`.
- **Zero Source Leakage:** Findings, reports, audit logs, and plan files record file paths and line numbers — never source text or secrets.
- **Sandbox-Enforced Purity:** Automated tests (`test/sandbox.test.ts`) enforce that recipes and detect rules cannot write files, open network sockets, or spawn processes.
- **Offline LEAP Governance:** Dependency checks read offline LEAP catalog exports and `package-lock.json` without querying external registries or reading `.npmrc`.

---

## CLI Command Reference

<details>
<summary><strong>Click to expand all 30+ NEXUS CLI commands</strong></summary>

| Command | What it does |
|---|---|
| `doctor` | Checks Node, git, npm, temp folder, and parser; with `--project`, checks one service. |
| `scan <dir>` | Reads `engines`, `.nvmrc`, Dockerfiles, CI files, and Node version pins (read-only). |
| `inventory <dir>` | Lists HTTP routes, jobs, messaging entry points, and library exports (file and line only). |
| `detect <dir>` | Scans for removed, deprecated, and behavior-changed Node APIs (`NX-R001`–`NX-R065`). |
| `diagnose <dir>` | Autonomous diagnostics combining scan, compat rules, deps/framework analysis, conflicts, and risk score. |
| `classify-failure` | Classifies a migration error message into a root-cause category with remediation. |
| `plan --project <dir>` | Evaluates every Node major rung up to 24 with Knowledge Base entries and rules. |
| `recipes [list\|search\|explain\|conflicts]` | Inspects all `25` code, `8` config, and `4` composite recipes and checks conflicts. |
| `recipe <new\|lint\|test>` | Recipe SDK scaffolding, linting, and fixture testing for custom recipes. |
| `run <dir>` | Executes recipes (`--type-aware`, `--write`, `--plan-out`, `--check`). Dry run by default. |
| `preview <dir>` | Non-mutating diff preview with risk classification and estimated edits (`--from`, `--to`, `--include-config`). |
| `apply <dir>` | Applies a hash-locked plan generated by `nexus run --plan-out`. |
| `suggest` / `fix <dir>` | Prints or interactively applies individual `REVIEW` proposals (`--accept <id>`). |
| `bump-runtime <dir>` | Opt-in Node 24 version updates across Dockerfiles, `.nvmrc`, `engines.node`, and `setup-node`. |
| `audit-security <dir>` | Banking-grade security audit for weak crypto, hardcoded secrets, and install-script risks (`--strict`). |
| `cicd <provider>` | Generates CI/CD pipeline templates (`github-actions`, `jenkins`, `gitlab-ci`, `azure-devops`, `generic`). |
| `ai-diagnose <dir>` | Runs the 8-agent `MultiAgentCoordinator` diagnostic workflow (zero-egress deterministic mode by default). |
| `compat <scan\|explain\|plan\|report>` | Compatibility intelligence engine over the `121`-entry Knowledge Base and `NX-R*` rules. |
| `deps <dir>` / `deps-graph <dir>` / `deps-plan <dir>` | Lockfile inspection, dependency graph, N-API vs V8 ABI native checks, banking profile, and gated upgrades. |
| `advisories <dir>` / `licences <dir>` | Offline dependency advisory and licence compliance checks. |
| `frameworks detect <dir>` | Detects Express 5, Fastify 5, NestJS, Koa, Hapi, Next.js, Nuxt, TypeScript, Jest, and build tools. |
| `leap check <dir>` | Validates `package-lock.json` against an offline LEAP catalog export. |
| `module-graph <dir>` / `path-plan <dir>` | CJS/ESM module dependency graph and multi-hop upgrade path planning. |
| `test-gen <dir>` / `replay` | Generates characterization tests outside the repo and replays baseline/target scenarios. |
| `runtime-verify <entry>` / `runtime-compare` | Isolated runtime startup/rejection/shutdown verification and baseline-vs-target regression comparison. |
| `baseline <init\|record\|check>` / `compare` | Records and verifies pre-migration behavioral evidence against Node 24 runs. |
| `validate <dir>` | Installs with scripts ignored and runs the service test suite. |
| `report [dir]` / `compare-report` | Generates JSON, Markdown, CSV, JSONL, or Before/After `full-html` reports outside the repo. |
| `rollback` / `quality-gate` / `deploy-check` / `benchmark` | SHA-256 selective rollback, quality gates with waivers, rollout checklists, and benchmarks. |
| `plugins <list\|register\|enable\|disable\|remove>` | Manages allowlist-enforced NEXUS extension plugins. |
| `org` / `fleet` / `campaign` / `fleet-metrics` / `migrate-all` | Multi-repo discovery, contract checks, dependency-ordered rollout plans, and campaign orchestration. |
| `certs <dir>` / `sbom <dir>` | Certificate inventory (path/type/size only) and CycloneDX 1.5 SBOM generation. |
| `mcp` | Starts the local stdio JSON-RPC 2.0 MCP server for AI coding agents. |
| `serve [--port 4310] [--host 127.0.0.1] [--auth-env <var>] [--state-dir .nexus-control-plane] [--campaign-root <dir>] [--rate-limit 120]` | Starts the HTTP Control-Plane API & 6-tab CSP-locked Web Dashboard (`http://127.0.0.1:4310/`). |
| `selftest` / `explain <topic>` / `config validate <file>` | Verifies the NEXUS installation, explains rules/errors, and validates `nexus.config.yaml`. |

</details>

---

## Repository Layout

<details>
<summary><strong>Click to expand full directory structure & deeper docs</strong></summary>

```text
src/ai             AI safety, provider abstraction, project understanding, KB, retrieval, agents & benchmark
src/api            Public programmatic API
src/baseline       Behavioral baseline capture & comparison
src/cli            CLI command registrations (index.ts + register-*.ts)
src/commands       Report, deps, certs, validate, sbom, test-gen
src/compat         121-entry Compatibility KB facade, semantic analysis & risk scoring
src/control-plane  Multi-repo campaigns, waves, jobs, fleet metrics
src/core           Runner, orchestrator, preview, ast-transforms, git safety, write journal, conflicts
src/deps           Dependency graph, intelligence, N-API/V8 ABI, banking profile, frameworks
src/detect         Removed/deprecated/behavior-change API rules (NX-R001..R065)
src/ecosystem      Universal discovery, framework adapters, tooling analyzer, package catalog, matrix
src/enterprise     Transactions, autonomous orchestrator, multi-service, banking security, CI/CD, rollback
src/fleet          Sequential fleet ledger
src/healing        Autonomous diagnostics & failure classification
src/intelligence   CJS/ESM module graph & upgrade path planning
src/inventory      Routes, jobs, exports discovery
src/leap           Offline LEAP catalog validation
src/memory         Governed cross-service learning
src/org            Cross-repo contracts, shared-library checks, rollout plans
src/plugins        Allowlist-enforced plugin manager, SDK, isolated runner, trust & local registry
src/portfolio      Multi-tenant org hierarchy, app/service catalog, prioritizer & progress tracker
src/recipes        25 code recipes, 8 config recipes, 3 opt-in recipes
src/runtime        Isolated runtime verification & regression detection
src/scanner        Read-only configuration & environment scan
src/sdk            Recipe & extension SDK
src/upgrade        Hop-by-hop upgrade orchestrator
vscode-extension/  VS Code Migration Workbench extension
data/              knowledge-base.json (121 entries), dependency-compat.json (200 packages)
ops/               Claude Code kit: hooks, prompts, runbooks
docs/              Specification, architecture, parity matrix, operator & VDI guides
test/              Vitest test suites and synthetic service fixtures
fixtures/          Sample service fixture
```

Deeper documents: [docs/index.md](docs/index.md) · [docs/getting-started/quick-start.md](docs/getting-started/quick-start.md) · [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) · [docs/CLI_REFERENCE.md](docs/CLI_REFERENCE.md) · [docs/API_REFERENCE.md](docs/API_REFERENCE.md) · [docs/CONFIGURATION_REFERENCE.md](docs/CONFIGURATION_REFERENCE.md) · [docs/RECIPE_REFERENCE.md](docs/RECIPE_REFERENCE.md) · [docs/FRAMEWORK_COMPATIBILITY_MATRIX.md](docs/FRAMEWORK_COMPATIBILITY_MATRIX.md) · [docs/FAQ.md](docs/FAQ.md) · [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) · [docs/UPGRADE_GUIDE.md](docs/UPGRADE_GUIDE.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) · [LICENSE](LICENSE) · [AGENTS.md](AGENTS.md)

</details>

---

## Install & Quick Check

```bash
npm ci
npm run build
npm run verify
node dist/cli/index.js doctor
node dist/cli/index.js scan fixtures/sample-service
node dist/cli/index.js plan --from 14 --to 24
node dist/cli/index.js run fixtures/sample-service --recipe nexus.util-is-array
```

On an air-gapped machine with no registry access: `npm run build && npm run bundle`, then follow [docs/VDI-GUIDE.md](docs/VDI-GUIDE.md).

---

## What is not finished

- **`DEF-02` (Windows VDI & Docker):** All macOS/Linux suites are verified; Windows 10/11 VDI PowerShell execution and `nexus validate --provider docker` await target-host verification.
- **`DEF-04` (`4` second-hand KB entries):** `4` of `121` entries (`KB-052`, `KB-108`, `KB-109`, `KB-114`) are intentionally marked `second-hand` pending `nodejs.org` confirmation.
- **Loopback HTTP in Restricted Sandboxes:** `test/replay-template.test.ts` and `/api/*` server tests bind `127.0.0.1`; when loopback networking is permitted, all **267 / 267** test files pass (`0` failures).
- **Browser & VS Code Extensions:** MV3 browser extension lives in `browser-extension/` ([docs/extension/README.md](docs/extension/README.md)); VS Code extension lives in [vscode-extension/](vscode-extension/README.md).
- **Assumptions ([docs/OPEN-ITEMS.md](docs/OPEN-ITEMS.md)):** The package manager is `npm`, and LEAP is consumed via an offline catalog export.
