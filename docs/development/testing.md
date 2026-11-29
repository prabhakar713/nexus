# Testing & Debugging Guide

## Test Commands
- **Full suite:** `npm test` (`vitest run` — `194` test files, `4,088` passing tests).
- **Single test file:** `npx vitest run test/phase10-recipe-factory.test.ts`.
- **Recipe sandbox purity:** `npx vitest run test/sandbox.test.ts`.
- **Full release gate:** `npm run verify` (`install`, `build`, `typecheck`, `test`, smoke checks).
- **Docs link & script check:** `npm run verify:docs`.

## Debugging Tips
- Run CLI commands from source with `npm run dev -- <command>` or build first (`npm run build`).
- Inspect `dist/` build errors via `npm run typecheck`.
