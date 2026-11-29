# NEXUS Documentation Gap Analysis

**Last Verified:** 2026-11-29

## P0 — Outdated / Misleading Claims
1. **Stale Test Baseline in `README.md`:** Listed `179 / 181` test files (`4,023` passed) and claimed `replay-template.test.ts` was unfinished; actual verified suite is **`194 / 194` test files passed (`4,088` passed, `33` skipped, `0` failed)**.

## P1 — Missing Onboarding, Contributor & Security Entry Points
2. **Missing Root Onboarding Files:** `CONTRIBUTING.md`, `SECURITY.md`, and `.env.example` did not exist.
3. **No Structured Quick-Start or Navigation Hub:** `docs/` contained 47+ flat files without a `docs/index.md` hub or `docs/getting-started/quick-start.md` walkthrough.
4. **Missing Phase 10–12 Documentation:** `nexus coverage`, `nexus monitor`, `nexus plugins init/validate/search/install`, `src/portfolio/` multi-tenant APIs, and `/api/portfolio/*` were undocumented in user-facing guides.

## P2 — Verification & CI Gaps
5. **No Automated Link / Command Verification:** No script existed to check internal Markdown links, image paths, or `npm` script references in CI (`.github/workflows/ci.yml`).
6. **VS Code vs Browser Extension Clarity:** Needed explicit clarification that NEXUS ships `vscode-extension/` (VS Code), with no Chrome/browser extension in the repository.
