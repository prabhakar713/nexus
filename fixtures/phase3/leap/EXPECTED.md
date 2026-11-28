# leap: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Files: `leap-catalog.json` (exported 2026-09-01T00:00:00Z) and `dependency-db.sample.json` (a small stand-in for `research/dependency-db`; SPEC F3 section 6 defines the adapter from the real `_analysis.json`).

## Command

```
nexus leap check ../node14-lockfile-v1 \
  --catalog leap-catalog.json --depdb dependency-db.sample.json \
  --leap-host leap.example.invalid --now 2026-11-28T00:00:00Z
```

`nexus deps <dir> --leap <catalog>` is the same analysis embedded in the `deps` output (adds a `leap` object to each dependency and a `leapSummary`); `leap check` is the dedicated gate-style command. Exit 1 (two blocked). Output shape (`nexus-leap-check`, schema 1):

```json
{
  "schema": 1,
  "kind": "nexus-leap-check",
  "service": { "dirName": "node14-lockfile-v1", "packageName": "synthetic-node14-service" },
  "target": 24,
  "lockfile": { "file": "package-lock.json", "lockfileVersion": 1, "packages": 5 },
  "npmrc": { "present": true, "location": "project", "contentRead": false },
  "catalog": { "file": "leap-catalog.json", "exportedAt": "2026-09-01T00:00:00Z", "ageDays": 88, "maxAgeDays": 30, "stale": true, "packageCount": 5 },
  "depdb": { "file": "dependency-db.sample.json", "entryCount": 3 },
  "dependencies": [ "... 5 entries, see table ..." ],
  "summary": { "checked": 5, "direct": 4, "transitive": 1, "verdicts": { "ok": 2, "review": 1, "blocked": 2, "unknown": 0 } },
  "warnings": [ { "code": "CATALOG_STALE", "detail": { "ageDays": 88, "maxAgeDays": 30 } } ],
  "notes": [ { "code": "LOCKFILE_V1_PARTIAL" }, { "code": "ENGINES_UNKNOWN" } ],
  "verdict": "FINDINGS",
  "complete": false
}
```

(`packageName` is whatever is in the fixture's `package.json` `name`; the test reads it from there instead of hard-coding.)

## Per-dependency results (sorted by name, code-unit order)

| name | installed | direct | dev | hostClass | inCatalog | installedInLeap | recommendedTarget | targetInLeap | deprecatedInstalled | verdict | reasons (blocking/review) | info |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| accepts | 1.3.8 | no | unknown | leap | yes | **yes** | null | unknown | no | ok | | NO_RECOMMENDATION |
| express | 4.17.1 | yes | no | leap | yes | yes | **4.21.2** | **yes** | no | ok | | UPGRADE_NEEDED_TARGET_AVAILABLE |
| left-pad | 1.3.0 | yes | no | **public-npm** | yes | yes | 1.3.0 | yes | **yes** | **blocked** | RESOLVED_NON_LEAP, DEPRECATED_IN_LEAP | |
| legacy-internal-lib | 0.4.2 | yes | no | leap | **no** | **no** | null | unknown | unknown | **blocked** | NOT_IN_LEAP | CATALOG_GAP_SUSPECTED, NO_RECOMMENDATION |
| mocha | 9.2.2 | yes | **yes** | leap | yes | yes | 10.8.2 | **no** | no | **review** | TARGET_NOT_IN_LEAP | |

Verdict rules (abridged; **SPEC section 3.5 is authoritative**, it adds `COMPAT_BROKEN`, `COMPAT_UNKNOWN`, `HOST_UNKNOWN`, `NAME_REDACTED`), first match wins per dependency:

1. `blocked`: `NOT_IN_LEAP` (installed version missing from the catalog or package absent), or `RESOLVED_NON_LEAP` (hostClass `public-npm` or `other`), or `DEPRECATED_IN_LEAP` on the installed version.
2. `review`: `TARGET_NOT_IN_LEAP` (the depdb recommends a version that the catalog does not list) or `NODE_ENGINE_CONFLICT` (catalog `nodeEngines` for the installed version excludes 24 and no recommended target exists).
3. `unknown`: no catalog loaded for this package class AND no lockfile data; never produced in this fixture.
4. `ok` otherwise.

Reason order inside `reasons`: blocking reasons before review reasons, then alphabetical. `info` codes never change the verdict.

Totals: ok 2 (accepts, express), review 1 (mocha), blocked 2 (left-pad, legacy-internal-lib). Overall verdict `FINDINGS`; `complete` **false** because the catalog is stale (one UNPROVEN fact) so the verdict can never be `CLEAN` on a stale catalog.

## Variants (each is an acceptance test)

| Variant | Expected |
|---|---|
| `--max-age-days 120` | `stale` false, `warnings` empty, `complete` **true**, still `FINDINGS`, exit 1 |
| `--now 2026-09-01T00:00:00Z` | ageDays 0, not stale |
| `--now 2026-08-01T00:00:00Z` (before `exportedAt`) | warning `CATALOG_FROM_FUTURE`, ageDays null, `stale` false, `complete` false |
| without `--depdb` | `depdb` null; `recommendedTarget` null for all; express verdict still `ok` and no `UPGRADE_NEEDED_TARGET_AVAILABLE`; mocha verdict `ok`; blocked count unchanged (2) |
| without `--leap-host` | all non-public hostClass become `unknown`; left-pad stays `blocked` (public-npm is recognised without config); other dependencies unaffected; warning `LEAP_HOST_NOT_CONFIGURED` |
| `--fail-on review` | exit 1 (already 1); on a dir where only `review` exists, exit 1 instead of 0 |
| `--fail-on blocked` (default) | exit 0 on a dir with only `review` or `ok` results |
| `--fail-on inconclusive` | exit 1 unless verdict `CLEAN` |
| catalog file missing | exit 2, stderr `nexus: cannot read catalog`, stdout empty |
| catalog malformed JSON | exit 2, stderr names the file, no catalog content echoed |
| catalog schema invalid (list below) | exit 2, stdout `{ "valid": false, "errors": [ { "path": "packages[1].versions", "message": "..." } ] }` like `config validate` |
| lockfile absent | exit 2 `nexus: no package-lock.json` (npm only; ASSUMPTION A-01) |
| lockfileVersion 1 | the fixture case: `direct` and `dev` come from package.json, `resolved` hosts from the lockfile, engines are unknown so `NODE_ENGINE_CONFLICT` cannot be evaluated (reported once as a top-level `notes` entry `ENGINES_UNKNOWN`, not per package, so the table above is complete) |
| lockfileVersion 2 or 3 | works the same; `lockfile.lockfileVersion` 2 or 3; `engines` from the lockfile feed `NODE_ENGINE_CONFLICT` |
| `--out <inside dir>` | exit 2, nothing written |
| network | the command makes no network call (test replaces `node:net`, `node:http`, `node:https`, `node:dns` with throwing stubs; the command still exits as expected) |

Catalog schema invalid cases (one test each): missing `exportedAt`; `exportedAt` not an ISO-8601 instant; `packages` not an array; duplicate `name`; `versions` not an array of strings; a version that is not valid semver; `deprecated` entry that is neither `"*"` nor a listed version; `nodeEngines` key not in `versions`; unknown top-level key `token` (rejected, never echoed).

## Dependency-DB adapter (what the sample stands for)

`dependency-db.sample.json` entry shape: `{ name, ranges: [ { range, node24: "works" | "needs-upgrade" | "breaks" | "unknown", recommended: <version|null> } ] }`. The first matching range (in file order) whose semver range contains the installed version wins. If no range matches the status is `unknown` and the dependency gets info `NO_RECOMMENDATION`. The adapter for `research/dependency-db/raw/_analysis.json` is a separate pure function (`adaptAnalysis`) with its own test; the sample file is what tests use so that they do not depend on the research data.
