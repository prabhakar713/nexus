# selftest: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. `selftest.expected.example.json` is an **example** (a Windows VDI result with two warnings). Tests assert structure and the check list, not the host-specific values.

## Command

`nexus selftest [--out <file outside any repo>] [--format json|text] [--keep]`

Runs without npm and without network. It materialises the embedded fixture (`data/selftest/`, copied by `make-portable.mjs` as part of `data/`) into an OS temp directory with a path containing a space (`nexus selftest <random>`), runs the real pipeline functions in-process (`scan`, `detect`, `plan`, `run` in dry-run, `report`, `inventory`, `deps` on a v1 lockfile), then deletes the temp directory (unless `--keep`).

## Check list (24 checks; ids are stable; order is part of the contract)

| id | name | required | what it proves | warn/fail code examples |
|---|---|---|---|---|
| ST-01 | node-version | yes | running Node major >= 24 (fail otherwise: the bundle is for Node 24) | `NODE_TOO_OLD` |
| ST-02 | platform | no | platform and arch recorded (names only) | |
| ST-03 | bundle-integrity | yes | `MANIFEST.sha256` of the bundle matches files (skipped as `notRun` when not in a bundle) | `HASH_MISMATCH` |
| ST-04 | knowledge-base | yes | `data/` KB loads and validates | |
| ST-05 | parser | yes | ts-morph parses the embedded fixture | |
| ST-06 | embedded-fixture | yes | fixture files present with expected sha256 | |
| ST-07 | scan | yes | scan finds the known 3 findings in the fixture (ids, not text) | |
| ST-08 | detect | yes | detects Express on lockfile v3 fixture | |
| ST-09 | plan | yes | plan produces the expected rule list | |
| ST-10 | run-dry-run | yes | dry-run reports changes without writing (fixture untouched, hash compared) | |
| ST-11 | report | yes | report renders MIG ids for the fixture | |
| ST-12 | inventory | yes | inventory of the fixture returns the known route count | |
| ST-13 | deps-lockfile-v1 | yes | a v1 lockfile is read as partial (`partial: true`, `missing` non-empty), never regenerated | |
| ST-14 | git | no | `git --version` runs (spawn, no shell) | `GIT_MISSING` |
| ST-15 | git-identity | no | `user.name` and `user.email` are set (yes/no only; values never read into output) | `NOT_CONFIGURED` |
| ST-16 | temp-writable | yes | temp dir can be created and removed | |
| ST-17 | path-with-spaces | yes | a path containing a space works for read and write | |
| ST-18 | path-non-ascii | no | a path with a non-ASCII letter works | `NON_ASCII_PATH_FAILED` |
| ST-19 | crlf-preserved | yes | a CRLF file edited by the engine keeps CRLF everywhere | |
| ST-20 | bom-preserved | yes | a BOM file keeps its BOM | |
| ST-21 | long-path | no | a path over 260 characters can be created (**report only, never fixes the registry setting**) | `ENAMETOOLONG` |
| ST-22 | utf8-roundtrip | yes | UTF-8 text with non-ASCII characters survives read/write | |
| ST-23 | clock-sane | no | system date is within 2024-01-01 .. 2100-01-01 | `CLOCK_IMPLAUSIBLE` |
| ST-24 | audit-log-writable | no | an audit-log file in temp can be appended | |

Status vocabulary: `ok`, `warn` (optional check failed), `fail` (required check failed), `notRun` (not applicable, for example ST-03 outside a bundle). `yes` is a boolean (true when ok). `code` is null or an upper-case reason code, never free text, never a path, never an error message from the OS.

Verdict: `PASS` (no warn, no fail, no notRun among required), `PASS_WITH_WARNINGS` (warn only), `FAIL` (any required `fail`), `INCOMPLETE` (a required check is `notRun`, which only ST-03 may be when run from a repo checkout; ST-03 is therefore `required: true` only inside a bundle, and the check list marks `required` accordingly). Exit: 0 for PASS and PASS_WITH_WARNINGS, 1 for FAIL or INCOMPLETE, 2 for usage errors (for example `--out` inside a git work tree).

## Redaction rules (negative tests)

1. `selftest.json` contains only: schema/kind/task/nexusVersion/runAt, `facts` (nodeMajor, platform, arch, shell name, bundle boolean), `checks`, `summary`, `verdict`. **No** paths, usernames, hostnames, home dir, git identity values, environment variable names or values, `process.argv`, temp dir names.
2. Test: set `HOME`/`USERPROFILE` to a directory with a unique marker name `SYN_HOME_MARKER_7C1E`, set `GIT_AUTHOR_NAME=SYN_GIT_NAME_MARKER`, `NPM_TOKEN=FAKE_TOKEN_DO_NOT_READ`; run `selftest --out <f>`; the marker strings and the OS user name appear in neither stdout, stderr nor the file.
3. `--out` is refused when it points inside a git work tree or when the file exists.
4. `--keep` prints the temp dir path **only to stderr as `nexus: kept <path>`**; the path is never in `selftest.json`. The flag is independent of `--out`.
5. Evidence use: the file is stored as `evidence/<service-or-bundle>/selftest.json`; task T14 evidence = this file plus the bundle hash from the manifest. `fleet` does not read it.

Scale: whole selftest completes in under 60 seconds on the reference VDI (ASSUMPTION A-14); a per-check timeout of 10 seconds turns a hang into `fail` with code `TIMEOUT`.
