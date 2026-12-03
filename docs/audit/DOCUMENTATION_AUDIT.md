# Documentation Accuracy Audit

| Document | Claimed | Actual Codebase | Status |
|---|---|---|---|
| `README.md` | `65` detect rules, `25` code + `8` config + `4` composite + `3` opt-in, `121` KB entries | Matches (`65`, `25+8+4+3`, `121`) | Accurate |
| `README.md` | `199 / 199` test files (`L12, L35, L454`), `30+` CLI commands (`L344`) | `219` `*.test.ts` files, `77` top-level CLI commands | Stale counts |
| `docs/SPEC.md` | `63` rules (`L17`), `119` KB entries (`L19`), `18` code recipes (`L23`), `200` dep records (`L25`) | `65` rules (`NX-R001`–`NX-R065`), `121` KB entries, `25` code recipes. The `200` dependency records match `data/dependency-compat.json`. SPEC still omits `serve`, `worker`, `visualize`, `ai-diagnose`, `plugins`, and `portfolio`. | Severely stale on rules, KB, and recipes |
| `CHANGELOG.md` | `[1.2.0]` intelligence/release-gate; `[1.1.1]` `199 / 199` tests | `[1.2.0]` accurate; `[1.1.1]` historical | Minor stale count |
| `CLAUDE.md` | Phase 3 CLI commands (`L54-59`) | `77` top-level commands including `serve`, `worker`, `ai-diagnose`, `plugins`, `portfolio` | Partially stale |
| `AGENTS.md` | Governance, safety gates, `npm run verify` | Matches | Accurate |
