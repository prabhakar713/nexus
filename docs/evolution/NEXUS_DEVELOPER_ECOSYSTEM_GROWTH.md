# NEXUS Developer Ecosystem Growth

- **Recipe Contribution Workflow (`nexus recipe <new|lint|test>`):**
  1. Scaffold recipe (`nexus recipe new`).
  2. Define `fromMajor`/`toMajor` and `SAFE`/`REVIEW` confidence gates.
  3. Add fixture tests (`nexus recipe test`).
  4. Validate purity (`test/sandbox.test.ts` ensures zero `node:fs`/`net`/`child_process` in `src/recipes/`).
  5. Submit for maintainer approval in `RecipeGovernanceRegistry` (`proposed -> validated -> approved`).
- **Untrusted Code Protection:** Third-party plugins run via `runPluginModuleIsolated()` (`--max-old-space-size`, stripped env, timeout) and never auto-promote to trusted core recipes.
