# Repository & Module Structure

| Directory | Responsibility | Key Entry Points |
|---|---|---|
| `src/api/` | Programmatic SDK & HTTP Control-Plane Server | `index.ts`, `server.ts` |
| `src/cli/` & `src/commands/` | Commander CLI & subcommand handlers | `src/cli/index.ts`, `register-*.ts` |
| `src/core/` | AST runner, write-journal, safe-write, git, node-version | `runner.ts`, `write-journal.ts`, `recipe.ts` |
| `src/recipes/` | `25` code + `8` config + `3` opt-in recipes & governance | `all.ts`, `index.ts`, `governance.ts` |
| `src/detect/` | `NX-R*` AST & config detection rules + type-aware checks | `index.ts`, `rules.ts`, `type-aware.ts` |
| `src/intelligence/` | Version model, collector, compat graph, factory, coverage, monitor | `version-model.ts`, `compat-graph.ts`, `recipe-factory.ts` |
| `src/plugins/` | Plugin SDK, extension host, sandbox runner, resolver, trust, registry | `manager.ts`, `sdk.ts`, `sandbox-runner.ts` |
| `src/portfolio/` | Multi-tenant org hierarchy, app/service catalog, prioritizer, progress | `tenant.ts`, `catalog.ts`, `prioritizer.ts`, `progress.ts` |
| `src/control-plane/` | Campaigns, durable job queue, worker pool, RBAC, PR providers | `campaigns.ts`, `job-queue.ts`, `worker-pool.ts`, `rbac.ts` |
| `src/enterprise/` | Policy engine, risk gates, banking security, supply chain, backup | `policy-engine.ts`, `supply-chain.ts`, `backup.ts` |
| `vscode-extension/` | Offline VS Code Migration Workbench extension | `extension.js`, `package.json` |
| `test/` | `194` Vitest test suites (`4,088` passing tests) | `phase10-*.test.ts`, `phase11-*.test.ts`, `phase12-*.test.ts` |
