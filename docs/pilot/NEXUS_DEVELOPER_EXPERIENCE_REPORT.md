# NEXUS Developer Experience Report

> **Note:** Because external pilot participants were not available in this session, this evaluation reflects a **structured internal usability walkthrough** executing the documented onboarding, CLI, SDK, Web Dashboard, and extension workflows.

## Findings
- **Onboarding & Documentation:** Updating `README.md` (`v1.1.1`) with a 30-second `nexus` CLI quickstart, `nexus serve` dashboard instructions, and `.mcp.json` snippet eliminated the earlier friction of `node dist/cli/index.js` paths.
- **CLI Usability Friction Found:** `nexus scan <dir> --json` exited `2` (`unknown option '--json'`) because `scan` outputs JSON by default without a `--json` flag, unlike `nexus detect` and `nexus diagnose`. Documented in [troubleshooting.md](file:///Users/BOSS/Downloads/NBD-X/nexus/docs/guides/troubleshooting.md) and logged as `PLT-01`.
- **Developer Confidence:** Confidence tags (`SAFE` vs `REVIEW` vs `UNPROVEN`), clean-git refusal before `--write`, and SHA-256 rollback manifests give clear, verifiable guardrails.
- **Web Dashboard & Extension:** The 6-tab Web Dashboard (`src/api/dashboard.ts`) makes Inspect/Detect/Portfolio/Workers telemetry visual without raw JSON parsing, and `NexusExtensionApiClient` mirrors the same contract.
