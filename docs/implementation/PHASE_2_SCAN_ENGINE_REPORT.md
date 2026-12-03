# Phase 2 report: scan and detection

## Existing architecture

`scanProject` (`src/scanner/index.ts`) reads manifests, version pins, lockfile presence, CI, and process-manager files. It does not parse application source.

`detectInDir` (`src/detect/index.ts`) lists source files, parses them with ts-morph, and matches `memberRules` / `callRules` built from the existing catalogue. Config files use text rules. Unreadable and unparsed files are `errors` or `skipped`. The verdict comes from `decideVerdict`.

Confidence (`SAFE`, `REVIEW`, `UNPROVEN`) was already separate from severity. Nothing turned that pair into a hop-specific status. Findings had a line and no column. Identical hits were not collapsed. `applyTypeAwarePass` collected `NX-R001` and `NX-R006` and never looked at those nodes.

The scanner picked one package manager by lockfile precedence and did not say when another lockfile, `packageManager`, workspace list, or `type` disagreed.

## Weaknesses this phase addressed

- One lockfile name was treated as the install tool even when others were present.
- A finding could be `must-fix` and `REVIEW` with no status that said it was not confirmed.
- A hit was reported the same way for a target that has not reached the rule's major.
- `createCipher` and `process.assert` were listed for the type pass and then ignored.
- Detect JSON had no duration or duplicate count.

## What was implemented

Completed:

- Scan report fields `lockfiles`, `workspaces`, `scriptNames`.
- Warnings when several lockfiles exist, when `packageManager` disagrees with the chosen lockfile, and when package `type` fields disagree. Precedence is unchanged: pnpm, then yarn, then npm.
- Root dependency names Vitest, Mocha, Webpack, esbuild, and TypeScript, next to the frameworks already recognised.
- `validateHit` / `annotateFindings`: `confirmed`, `likely`, `needs-review`, `not-applicable`, `unable-to-validate`. Severity is not changed.
- `nexus detect --from` and `--to`. Default target remains 24. Rules still all run.
- Column on AST hits. Text rules stay line-only.
- Exact duplicate collapse (`duplicatesCollapsed`).
- `stats.filesDiscovered` and `stats.parseFailures`. Wall time is not stored on the report: the detect sandbox forbids a clock inside `src/detect`, and a stored duration made two otherwise identical JSON prints differ.
- Type-aware pass now drops `NX-R001` when the receiver type text does not contain `crypto`, and `NX-R006` when it does not contain `Process`. `any` and `unknown` are kept.

Not done, and not claimed:

- No new detect rules.
- No `false-positive` status. The type pass deletes a hit; it does not label one.
- No grouping of many files into one dependency root cause.
- No fetch of Node.js docs during a scan. `sinceMajor` is the value already stored on the rule.
- `plan` was not rewritten. Intermediate majors stay there.
- Yarn and pnpm versions are not executed. The lockfile name is the evidence.
- Heap size is the process heap, not a scan-only measurement.

## Tests

`test/scan-engine-phase2.test.ts`:

- Three lockfiles, precedence pnpm, both warnings.
- Workspaces from `package.json` and `pnpm-workspace.yaml`, script names, Vitest, disagreeing `type`, nested `engines.node`.
- Confirmed vs not-applicable vs needs-review vs unable-to-validate vs likely.
- Duplicate collapse.
- `crypto.createCipher` column and status for targets 24 and 20.
- Type-aware drop of a local `box.createCipher`, keep of `crypto.createCipher`.

## Commands

Node v24.22.3, darwin arm64, 2026-12-03.

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint:hygiene` | passed, 420 files, `as-any` 0/25 |
| `npm run verify:docs` | passed, 98 Markdown files, 0 broken links |
| `npm run build` | exit 0 |
| `npm test` | **221 files, 4171 passed, 33 skipped, 0 failed**, 34.79s |

The one-file `crypto.createCipher` detect in `test/scan-engine-phase2.test.ts` took 25ms in the targeted run on this machine. That is the test duration, not a separate profiler. No large monorepo was timed. `detectInDir` does not store a duration, because a clock inside `src/detect` fails the purity check and a stored duration made two JSON prints of the same tree differ.

## Files

- `src/scanner/index.ts`
- `src/detect/index.ts`
- `src/detect/validate.ts` (new)
- `src/detect/type-aware.ts`
- `src/core/pretty.ts`
- `src/cli/index.ts`
- `test/scan-engine-phase2.test.ts` (new)
- `test/pretty.test.ts`, `test/html-report.test.ts`, `test/html-gates.test.ts` (new required report fields)
- `docs/architecture/SCAN_ENGINE.md`
- `docs/architecture/DETECTION_ENGINE.md`
- `docs/architecture/VALIDATION_ENGINE.md`
- `docs/architecture/COMPATIBILITY_ENGINE.md`

## Limitations

A custom object whose TypeScript type text happens to contain the letters `crypto` or `Process` is not suppressed. A real `crypto` import whose type text does not contain `crypto` would be suppressed. The test covers the NodeNext `import crypto from 'crypto'` case that was run here.

`os` and workspace package manager versions are not read from the lockfile body.

Detect still scans every rule against every file. `--to 20` changes the status, not the search.

## Next phase

Do not add rules to raise the count. The rollback manifest for `run`, `apply`, and `upgrade` is now written after a successful write. See the phase 1 report.
