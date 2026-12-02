# 02 — Module Architecture

**Diagram:** [02-module-dependencies.mmd](diagrams/02-module-dependencies.mmd)

NEXUS organizes its `30` source directories under `nexus/src/` into strict dependency layers:
- **Boundary Layer (`src/cli/`, `src/api/`, `src/commands/`):** Parses user arguments, enforces auth/RBAC (`src/control-plane/governance.ts`), and formats reports (`src/core/egress.ts`, `src/core/html-report.ts`).
- **Analysis Layer (`src/scanner/`, `src/detect/`, `src/deps/`, `src/compat/`, `src/inventory/`):** Read-only discovery, `ts-morph` AST parsing (`newAnalysisProject`), binding resolution (`src/core/binding.ts`), and confidence scoring (`src/core/confidence.ts`).
- **Transformation & Healing Layer (`src/core/runner.ts`, `src/recipes/`, `src/upgrade/`, `src/healing/`):** Pure AST recipes (verified free of `node:fs`/`net`/`child_process` by `test/sandbox.test.ts`), atomic writes (`src/core/safe-write.ts`), and 8-stage validation.
- **Enterprise & Intelligence Layer (`src/control-plane/`, `src/enterprise/`, `src/portfolio/`, `src/intelligence/`, `src/ai/`, `src/plugins/`):** Multi-tenant portfolio catalog, job queue, worker pool, watchlists, freshness engine, failure intelligence, and isolated plugin runner.
