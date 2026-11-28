# Dependency compatibility database (Node 24)

File: `data/dependency-compat.json`. Schema and matcher: `src/core/dependency-compat.ts`. Used by `nexus deps <dir> --target 24` (`src/commands/deps.ts`). Tests: `test/dependency-compat.test.ts`.
Sources: `docs/DEPENDENCY-SOURCES.md` (every URL the research read). Import tool for a new research drop: `scripts/import-dependency-compat.mjs`.

## Evidence date

The data is a snapshot. **Evidence and research date: 2026-11-28** (`checkedOn` in the file). It was gathered by reading vendor and package-author pages, changelogs and registry metadata on that day, by the research agent. NEXUS did not re-check any record. Nothing in the database is a statement by the bank's vendors, and none of it was run on a real service. Treat a `supported` verdict as "the package author or vendor said so on that date", not as a test result.

## What it holds

200 package records (top-level keys: `schemaVersion`, `title`, `checkedOn`, `statusDisclaimer`, `projection`, `nodeFacts`, `generalSources`, `records`, `topRiskForBank`, `oldMajorsCannotRunOnNode24`, `empiricalTests`). Each record has the npm `name`, `node24Support`, `node24Scope`, `evidenceLevel`, `node24Evidence[]` with URLs, `native`, `installScripts`, `latest.version`, `checkedOn`, `recommendedAction`, `risk`, `bankImpact`, and an ordered `nexusMatchRules[]`.

The file is checked with a zod schema before use (`CompatDbSchema`). A file that does not match is refused with the field path; `deps` then exits 2 and prints nothing from it. The schema major (`schemaVersion` 1.x) must be understood.

## Verdicts

| Verdict | Meaning | Order |
|---|---|---|
| `blocker` | Evidence that this version cannot run or build on Node 24 | most severe |
| `replace` | Deprecated or abandoned: replace the package | |
| `upgrade` | The installed version is too old for Node 24, and a newer one is named | |
| `verify` | No evidence either way, or evidence NEXUS cannot trust (see the guards). Test it | same level as `unknown-package` |
| `unknown-package` | Not in the database. This means "not evaluated", never "no problem found" | same level as `verify` |
| `supported` | A rule whose evidence is a statement by the package author or vendor says this version works | least severe |

The first rule in `nexusMatchRules` whose semver range contains the installed version wins (pre-releases included). Every record ends with a catch-all rule. A package is listed once per installed instance (nested copies under `node_modules/x/node_modules/y` are evaluated separately with their own versions and lockfile paths); the package summary takes the worst verdict.

Guards that can only lower a `supported` result to `verify`, never raise anything:
- **Newer than researched.** The installed version is newer than `latest.version` in the record. The author may have changed something since.
- **Stale data.** The database is more than 90 days old (see Staleness).
- **Not plain semver.** A git, file or tarball version cannot be range-matched, so it is `verify` whatever the record says.
- **No rule covers the version.** `verify`, with the reason.

Platform sub-packages (`@esbuild/*`, `@img/sharp-*`, `@rollup/rollup-*`, `@napi-rs/*` and similar) are attributed to their parent package and are not reported as unknown.

## Vendor evidence beats registry engines

A lockfile `engines.node` is what the package declares. A vendor page or changelog saying "supports Node 24" beats an `engines` range that excludes 24 (this happens when engines lag the vendor's own support statement). When a record says `supported` and the lockfile engines exclude 24, NEXUS keeps `supported`, puts the package in the findings with a `contradiction` that shows both facts, and does not list it under `supported`, so a person sees it. When the record says `verify` and the engines exclude 24, the verdict becomes `upgrade`. For a package that is not in the database, engines that exclude 24 give `upgrade` (source `generic`). An `engines` range that allows 24 never makes a package `supported`.

## Staleness (30, 90, 180 days)

Age is `--today` (or the clock) minus `checkedOn`.

| Age | Effect |
|---|---|
| 30 days or less | `fresh` |
| more than 30 days | `warn`: a note in the report and on stderr |
| more than 90 days | `degrade`: every `supported` becomes `verify` (the reason says so) |
| more than 180 days | `fail`: the note says not to use the report for a go/no-go decision. With `--strict`, `deps` exits 1 |
| today before the data's date | `not-evaluated` (a wrong clock is never guessed around) |

Why: dependency facts age quickly (a package may drop Node 24 in a patch). A database that is old must not produce a clean-looking answer.

## Options

| Option | Behaviour |
|---|---|
| `--compat-file <path>` | Use another database file (validated first). For the bank's own, newer data. Refused with exit 2 if invalid |
| `--today <YYYY-MM-DD>` | Date used for staleness. For reproducible runs and tests |
| `--strict` | Exit 1 if staleness is `fail` or any package has a `blocker` verdict |
| `--fail-on <verdict>` | Exit 1 if any package has that verdict or a more severe one (`blocker`, `replace`, `upgrade`, `verify`) |

`unknown-package` cannot be chosen for `--fail-on` (it is not a verdict that says something is wrong); read `compat.counts` and `coverage` for it. The database describes Node 24 only. With `--target` other than 24 the report has `compat.evaluated: false` and a reason; the old lockfile checks still run. Exit 2 (an error) still wins over 1.

## Native hints

`NATIVE_HINTS` in `src/scanner/index.ts` lists package names that usually contain native code. It grew from 24 to 51 names from the research (database clients, crypto, image, HSM and SFTP packages). A hint says "check this"; it is not a verdict.

## Examples from the research (reproduced in tests)

`research/dependency-db/watchlist-patterns.md` gave 35 `name@version` examples with verdicts, produced by the research agent's reference matcher. `test/dependency-compat.test.ts` runs the same 35 through the NEXUS matcher and expects the same verdicts. They agree. Other tests cover the lockfile shapes (v1, v2, v3, aliases, workspaces, links), duplicates, the guards, the contradiction rule, the staleness steps and the exit codes.

## How to refresh

1. Get a new `dependency-compat.json` from research (same schema).
2. `nexus deps <dir> --target 24 --compat-file <new file>` to try it. The built-in file is only replaced by a reviewed change to `data/dependency-compat.json`, with the new `checkedOn`.
3. `npm test` (the schema test and the watchlist examples must still pass).

## What this does not do

- It does not read the registry, install anything or call the network.
- It does not know the bank's private packages. They are `unknown-package`.
- It does not prove a package works. It says what its author said, on a date.
