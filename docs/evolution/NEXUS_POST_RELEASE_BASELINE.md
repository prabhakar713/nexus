# NEXUS Post-Release Baseline

- **Release State:** `enbd-nexus@1.1.1` (`package.json`, `npm run release:gate` passed: `1,270` entries, SHA-256 `57f935cfc375214112ce912f9b9616df332ccc1c9edafa6bbdb99e353582c10a`).
- **Test Baseline:** `201 / 201` test files passed (`4,105` passed, `33` skipped, `0` failed) as of Phase 17; no external production telemetry exists yet (synthetic & pilot data only).
- **Existing Intelligence Foundations:** `ReleaseIntelligenceCollector` (`src/intelligence/release-collector.ts`), `CompatibilityKnowledgeGraph` (`compat-graph.ts`), `runCompatibilityMonitor` (`compat-monitor.ts`), and `RecipeGovernanceRegistry` (`src/recipes/governance.ts`).
