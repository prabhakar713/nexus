# NEXUS Quick Start

Get from a fresh clone to your first verified Node.js migration scan in under 5 minutes.

## 1. Prerequisites
- **Node.js:** `>= 22.12.0` (verified on `v24.22.3`)
- **npm:** `>= 10`
- **Git:** `>= 2.30`

Check your versions:
```bash
node -v && npm -v && git --version
```

## 2. Clone, Install, Build & Verify
```bash
git clone https://github.com/prabhakar713/nexus.git
cd nexus
npm ci
npm run build
npm run typecheck
npm test
```
Expected result: `tsc` exits `0` and Vitest passes across all test suites (`194 / 194` files when loopback `127.0.0.1` is permitted).

## 3. Configuration (Optional)
NEXUS runs 100% offline with zero required environment variables. For HTTP Control-Plane (`nexus serve`) or optional AI settings, inspect [.env.example](../../.env.example).

## 4. Run Your First Workflow (Read-Only)
```bash
# 1. Check local toolchain health
node dist/cli/index.js doctor

# 2. Scan the included sample service (read-only)
node dist/cli/index.js scan fixtures/sample-service

# 3. Check Node 14 -> 24 compatibility
node dist/cli/index.js compat scan fixtures/sample-service --from 14 --to 24

# 4. Explore what NEXUS can automate vs manual-only
node dist/cli/index.js coverage --from 18 --to 24

# 5. Dry-run a recipe (never writes without --write)
node dist/cli/index.js run fixtures/sample-service --recipe nexus.util-is-array
```
Exit codes: `0` = clean/done, `1` = findings or failed gate, `2` = usage error or refused write.

## 5. Developer Time-Savers
| Need | Where to Look |
|---|---|
| Add a new AST recipe | `src/recipes/` + register in `src/recipes/index.ts` |
| Add a detect rule | `src/detect/rules.ts` or `src/detect/t38-rules.ts` |
| Add a CLI command | `src/cli/register-*.ts` + `src/commands/` |
| Add a plugin | `src/plugins/sdk.ts` (`defineNexusPlugin`) |
| Run a single test file | `npx vitest run test/phase10-recipe-factory.test.ts` |
| Verify docs & links | `npm run verify:docs` |

Next: [Your First End-to-End Migration](first-migration.md).
