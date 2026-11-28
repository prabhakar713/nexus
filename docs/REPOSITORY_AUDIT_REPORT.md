# Repository Audit Report

**Audit Date:** 2026-11-29  
**Scope:** Complete `nexus/` workspace (`938` files across `142` directories).

## 1. Subsystem Evaluation
- **Core Orchestrator (`src/core/runner.ts`, `src/upgrade/engine.ts`):** Deterministic, dry-run by default, range-bounded post-edit verification, crash-recovery journal (`src/core/write-journal.ts`), and persistent SHA-256 rollback manifests (`src/enterprise/rollback.ts`).
- **Parsing & AST Intelligence (`src/core/project.ts`, `src/detect/index.ts`):** `ts-morph` structural AST with binding/scope resolution and opt-in `--type-aware` `TypeChecker` (`typeOfExpr`). Preserves comments, formatting, BOM, and CRLF.
- **Compatibility Intelligence (`src/compat/`):** Zod-validated facade over `data/knowledge-base.json` (`121` entries) and `NX-R*` rules, with `severity × confidence` risk scoring.
- **Recipe Library (`src/recipes/`):** `25` binding-aware code recipes + `8` config recipes + `4` composite recipes, taxonomy catalog (`src/recipes/catalog.ts`), and pre-flight conflict detection (`src/core/recipe-conflicts.ts`). All recipe modules pass `test/sandbox.test.ts` purity checks.
- **Dependency & Framework Engine (`src/deps/`):** Full directed dependency graph, duplicate/peer/cycle/missing detection, `napi` vs `v8-abi` native module classification, banking profile, paired `@fastify/*` plugin alignment, and gated `applyDependencyPlan()`.
- **Enterprise Hardening (`src/enterprise/`):** Risk engine, configurable quality gates with waivers, EC2/VM/container deployment readiness, and real cold/warm performance benchmarking.

## 2. Production Readiness Rating
- **macOS / Linux:** **Enterprise Pilot** (ready for controlled pilot services; `npm run build` exits `0`).
- **Windows VDI & Docker:** **Unverified (`DEF-02`)** — requires execution on target Windows PowerShell and Docker daemon.
