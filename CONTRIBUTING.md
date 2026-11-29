# Contributing to NEXUS

Thank you for contributing to **NEXUS** (`enbd-nexus`).

## Prerequisites
- **Node.js:** `>= 22.12.0` (tested on `v24.22.3`)
- **npm:** `>= 10`
- **Git**

## Development Workflow
1. Install dependencies cleanly:
   ```bash
   npm ci
   ```
2. Build and type-check:
   ```bash
   npm run build
   npm run typecheck
   ```
3. Run tests and documentation checks:
   ```bash
   npm test
   npm run verify:docs
   ```
4. Full release gate:
   ```bash
   npm run verify
   ```

## Engineering Rules
- **Recipe Purity:** Modules under `src/recipes/` must remain pure functions of source text (no `fs`, network, `process`, or `Date`). Enforced by `test/sandbox.test.ts`.
- **Erasable TypeScript Syntax:** Prefer explicit field declarations over constructor parameter properties (`erasableSyntaxOnly` compatibility).
- **No Unapproved Network or Secrets:** Never commit `.env*`, tokens, or customer source code. See [SECURITY.md](SECURITY.md) and [AGENTS.md](AGENTS.md).
- **Onboarding Guide:** See [docs/development/contributing.md](docs/development/contributing.md) and [docs/getting-started/quick-start.md](docs/getting-started/quick-start.md).
