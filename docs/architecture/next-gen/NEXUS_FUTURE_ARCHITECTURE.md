# Nexus Future Architecture (Part 2, Part 8 & Part 9 Diagrams 2–3, 9–10)

> **Design Principle:** Evolve Nexus from a per-file static analyzer into a **2-pass, symbol-aware, empirically grounded Node.js 14–24 modernization platform** without microservices bloat or weakening existing safety gates (`applyPlan`, `scriptEnv`, external `.bak` rollback).

---

## 1. Proposed Future Architecture Diagram (Part 9 Diagram 2)

```mermaid
flowchart TD
  Interfaces["CLI / SDK / HTTP API / MCP / VS Code Extension"] --> Orchestrator["Modular Migration Orchestrator"]

  subgraph Discovery["Layer 1: Unified Discovery & Config Scanner"]
    Walker["Parallel Ignore-Aware Walker + Content-Hash Cache"]
    ConfigParsers["Config Extractors (Docker, K8s, Helm, CI, Terraform, Serverless)"]
    ManifestParsers["Manifest & Lockfile Graph (npm, yarn, pnpm, jsonc-parser, unbash)"]
  end

  subgraph Intelligence["Layer 2: 2-Pass AST & Compatibility Intelligence"]
    SyntaxFilter["Fast Syntax Pre-Filter (oxc-parser / keyword index)"]
    Pass1["Pass 1: ProjectFacts & ModuleSymbolGraph (oxc-resolver)"]
    Pass2["Pass 2: Version-Aware Rule & TypeChecker Engine (ts-morph)"]
    CompatDB["Versioned Compatibility DB (API + Registry + Empirical Matrix)"]
    Explain["Explanation & Confidence Engine (Evidence + Impact + Validation)"]
  end

  subgraph Execution["Layer 3: Governed Transformation & Isolated Validation"]
    RecipeEngine["Recipe Engine (Preconditions -> SiteBuilder -> Postconditions)"]
    Rollback["Write Journal + External SHA-256 Rollback Manifest"]
    SandboxVal["Isolated Validation (scriptEnv / Docker / Multi-Node Smoke + Bisect)"]
    Reporters["Reporters (SARIF 2.1.0, HTML + Mermaid Graphs, JSON, JUnit)"]
  end

  Orchestrator --> Discovery
  Discovery --> Intelligence
  Intelligence --> Execution
```

---

## 2. Component Interaction Diagram (Part 9 Diagram 3)

```mermaid
flowchart LR
  Scanner["Improved Repository Scanner"] -->|ProjectInventory + FileHashes| Graph["ModuleSymbolGraph & DepGraph"]
  Graph -->|ProjectFacts| Compat["Compatibility Intelligence Engine"]
  Graph -->|Candidate Files| AST["AST Intelligence Engine"]
  AST -->|Verified Bindings & Locations| Compat
  Compat -->|Versioned Findings| Recommender["Explanation & Recommendation Engine"]
  Compat -->|Eligible Sites| Recipes["Migration Recipe Engine"]
  Recipes -->|Plan + Preconditions| Apply["applyPlan + WriteJournal"]
  Apply -->|Modified Workspace| Validator["Isolated Validation Engine"]
  Validator -->|Regression / Bisect| Rollback["External Rollback Manifest"]
  Validator -->|Verified Metrics| Reporter["SARIF / HTML / JSON Reporters"]
```

---

## 3. Data Model / ER Diagram (Part 9 Diagram 9)

```mermaid
erDiagram
  PROJECT_SCAN ||--o{ RUNTIME_SURFACE : discovers
  PROJECT_SCAN ||--o{ DEPENDENCY_NODE : indexes
  DEPENDENCY_NODE }o--|| COMPAT_RECORD : matches
  COMPAT_RULE ||--o{ FINDING : emits
  COMPAT_RULE ||--o| MIGRATION_RECIPE : maps_to
  FINDING ||--|| EXPLANATION : carries
  MIGRATION_RECIPE ||--o{ RECIPE_SITE : produces
  MIGRATION_PLAN ||--o{ RECIPE_SITE : freezes_sha256
  MIGRATION_PLAN ||--|| VALIDATION_RUN : verified_by
  VALIDATION_RUN ||--o| ROLLBACK_MANIFEST : guarded_by
```

---

## 4. CI/CD Integration Diagram (Part 9 Diagram 10)

```mermaid
flowchart LR
  PR["Pull Request / Branch"] --> CI["CI Pipeline (GitHub Actions / GitLab / Jenkins)"]
  CI --> ScanStep["nexus scan + detect --format sarif"]
  ScanStep --> SarifUpload["Upload SARIF to Code Scanning"]
  CI --> DepsStep["nexus deps --why + compat check"]
  CI --> UpgradeDry["nexus upgrade --to 24 --check"]
  UpgradeDry -->|Findings / Plan| Gate["Policy Gate (bankingSensitive, baseline)"]
  Gate -->|Approved Sandbox| Validate["nexus validate --provider docker (Node 14..24)"]
  Validate -->|Pass| Report["Publish HTML + CycloneDX SBOM + Scorecard"]
```

---

## 5. Improved Scanning Engine Design (Part 2)

- **Unified Surfaces:** Extend `src/scanner/index.ts` beyond current `NOT_SCANNED` exclusions to add read-only config extractors for **Terraform** (`*.tf` `nodejs18.x`/`nodejs20.x`/`NODE_VERSION`), **Serverless Framework** (`serverless.yml` `provider.runtime`), and **Azure Pipelines / Buildpacks**, while keeping `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `.nvmrc`, `.node-version`, `Dockerfile*`, `docker-compose*.yml`, GitHub Actions, GitLab CI, Jenkinsfiles, K8s/Helm, `.npmrc` (path-presence only, never secret contents!), JS/TS/JSX/TSX, CJS/ESM, and native addons.
- **Parallelism, Caching & Incremental Scanning:**
  - Combine `FileSystemDetectCache` (`src/core/detect-cached.ts`) keyed by `(fileSha256, ruleSetHash, targetMajor, typeAware)` with a fast `oxc-parser` / token pre-filter so unchanged files and files lacking candidate Node APIs skip `ts-morph` AST construction completely.
  - Detect monorepo workspace roots (`package.json#workspaces`, `pnpm-workspace.yaml`) first, then fan out per-package scanning across `parallelAstRunner` workers.

---

## 6. Explanation-Based Recommendation Intelligence (Part 8)

Every finding (`FindingV2`) must populate a deterministic 10-field explanation record backed by `data/knowledge-base.json` and `data/dependency-compat.json`:
1. **What was detected** (rule title + exact AST/config node)
2. **Where** (relative path, line, column)
3. **Why it is a problem** (API removal, behavioral change, OpenSSL 3, ABI mismatch)
4. **Introducing Node.js version** (`sourceMajor -> introducedIn -> targetMajor`)
5. **Supporting evidence** (`nodejs.org` URL, DEP code, or `empiricalTests` ID)
6. **Impact if ignored** (runtime throw, silent behavioral drift, `ERR_OSSL_*`, native build failure)
7. **Recommended fix** (human-readable + code example)
8. **Auto-fix availability** (`boolean` + `recipeId`)
9. **Confidence** (`SAFE` / `REVIEW` / `UNPROVEN` + numeric score `0.0–1.0`)
10. **Validation requirement** (`reparse`, `typecheck`, `unit-tests`, `runtime-smoke`)
