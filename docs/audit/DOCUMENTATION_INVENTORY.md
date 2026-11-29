# NEXUS Documentation Inventory

**Last Verified:** 2026-11-29  
**Repository:** `/Users/BOSS/Downloads/NBD-X/nexus` (`enbd-nexus@1.0.0`)

| File | Purpose | Audience | Last Verified | Implementation Match | Completeness | Broken References | Action | Priority |
|---|---|---|---|---|---|---|---|---|
| `README.md` | Project overview, quickstart, CLI & architecture | All users & developers | 2026-11-29 | Outdated (listed `179/181` tests, missed Phase 10–12) | Partial | None | Update | P0 |
| `CLAUDE.md` | Claude Code & CLI working rules (synced with `ops/claude-setup/CLAUDE.md`) | AI & IDE developers | 2026-11-29 | Verified (`@AGENTS.md` import + guard hooks) | Complete | None | Keep synced | P1 |
| `AGENTS.md` | Core engineering, verification & safety rules | Developers & agents | 2026-11-29 | Verified (`npm run verify` contract) | Complete | None | Keep | P1 |
| `CHANGELOG.md` | Release history (`1.0.0`) | Users & maintainers | 2026-11-29 | Verified | Complete | None | Keep | P3 |
| `CONTRIBUTING.md` | Contributor workflow, PR & test requirements | Contributors | 2026-11-29 | Missing prior to audit | Missing | N/A | Create | P1 |
| `SECURITY.md` | Security boundaries, zero-egress & reporting | Security & contributors | 2026-11-29 | Missing prior to audit | Missing | N/A | Create | P1 |
| `.env.example` | Safe non-secret environment variable template | Developers & ops | 2026-11-29 | Missing prior to audit | Missing | N/A | Create | P1 |
| `docs/SPEC.md` | Core CLI & engine specification | Maintainers | 2026-11-29 | Partial (pre-Phase 10–12 additions) | Complete | None | Keep + link | P2 |
| `docs/CLI_REFERENCE.md` | CLI command reference | Users & operators | 2026-11-29 | Partial (missing `coverage`, `monitor`, new `plugins` cmds) | Partial | None | Supplement via `docs/guides/cli.md` | P2 |
| `docs/API_REFERENCE.md` | HTTP API & programmatic SDK reference | Integrators | 2026-11-29 | Partial (missing `/api/coverage`, `/api/monitor/check`, `/api/plugins`, `/api/portfolio/*`) | Partial | None | Keep + cross-link | P2 |
| `docs/CONFIGURATION_REFERENCE.md` | Config files & env vars | Developers & ops | 2026-11-29 | Partial | Partial | None | Supplement via `docs/guides/configuration.md` | P2 |
| `docs/PLUGIN_DEVELOPMENT.md` | Plugin authoring guide | Plugin authors | 2026-11-29 | Partial (pre-Phase 11 SDK/sandbox/registry) | Partial | None | Keep + link Phase 11 | P2 |
| `vscode-extension/README.md` | VS Code extension usage & build | IDE users | 2026-11-29 | Verified | Complete | None | Keep | P2 |
| `ops/README.md` | Operator runbooks & VDI workflow | Operators | 2026-11-29 | Verified | Complete | None | Keep | P2 |
| `.github/workflows/ci.yml` | CI verification (`npm run verify`) | Maintainers | 2026-11-29 | Verified | Partial (no `verify:docs`) | None | Update | P2 |
