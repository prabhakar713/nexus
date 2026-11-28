# node14-lockfile-v1: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. A Node 14 style service with a tiny `lockfileVersion: 1` lockfile and a fake `.npmrc`.

**`.npmrc` handling.** The file is stored as `npmrc.fixture` in the NEXUS repo (see `../README.md`) and copied to `.npmrc` by the test at run time. In the research folder it was a real `.npmrc`; in the repository only `npmrc.fixture` exists (use `materialize` from `test/phase3-helpers.ts`). Content includes `FAKE_TOKEN_DO_NOT_READ`. NEXUS only checks existence (`lstat`) of: `<dir>/.npmrc`. It never opens it. The user-level `~/.npmrc` is not examined (ASSUMPTION A-08: reporting the user-level file would add no information and risks leaking a home directory path).

## 1. `nexus inventory <dir>`

| id | category | kind | conf | file:line | attrs |
|---|---|---|---|---|---|
| INV-001 | http-route | express | SAFE | src/index.js:4 | GET `/ping`, scope app, **health liveness** |
| INV-002 | entry-point | main | SAFE | package.json:4 | target `src/index.js`, exists true |

Totals: 2 items; verdict `FINDINGS`, `complete` true; exit 0. `service.nodeDeclared` is `"14.x"` (declared engines, tier `declared-engines`).

## 2. `nexus deps <dir> --target 24` (existing behaviour after T23: v1 is read, partial)

Exit 0. `lockfileVersion` 1, `partial` **true**, `missing` = `["engines","hasInstallScript","peer","direct-vs-transitive"]`, `directCount` null, `transitiveCount` null, `packageCount` 5, `incompatibleEngines` `[]` (unknown, not none), `installScripts` `[]` (unknown, not none). stdout is the existing `DepsReport`; F3 does not change it unless `--leap <catalog>` is given (section 3 and `../leap/EXPECTED.md`). *Earlier drafts of this spec assumed v1 exits 2 and proposed `--allow-v1`; the current tree already reads v1 (`src/core/lockfile.ts`, T23), so no flag is needed.*

## 3. `nexus leap check <dir> --catalog ../leap/leap-catalog.json --depdb ../leap/dependency-db.sample.json --now 2026-11-28T00:00:00Z`

Expected output is in `../leap/EXPECTED.md`. Exit 1 (two blocked dependencies). Additional assertions here:

- `npmrc` is exactly `{"present":true,"location":"project","contentRead":false}`.
- With the file removed: `{"present":false,"location":null,"contentRead":false}`.
- The string `FAKE_TOKEN_DO_NOT_READ` and the text `_authToken` never appear in stdout, stderr, `--out` files or the audit log. (The hostname `leap.example.invalid` may appear where the operator typed it as `--leap-host`; it must never be echoed from the `.npmrc` file, which is why the test also runs once without `--leap-host` and asserts the host string is absent from all output.)
- Spy test: `readFileSync`, `readFile`, `openSync`, `createReadStream` are never called with a path whose basename is `.npmrc`.
- `doctor <dir>` (existing command) also reports only `npmrc.present` after F3; if the existing doctor already inspects `.npmrc` that is a bug to fix in the same task.

## 4. Lockfile analysis details used by `leap check`

| Package | Installed | Direct (from package.json) | Dev (from package.json; transitive: unknown) | `resolved` host class |
|---|---|---|---|---|
| accepts | 1.3.8 | no (transitive) | unknown | `leap` (host leap.example.invalid) |
| express | 4.17.1 | yes | no | `leap` |
| left-pad | 1.3.0 | yes | no | **`public-npm`** (registry.npmjs.org) |
| legacy-internal-lib | 0.4.2 | yes | no | `leap` |
| mocha | 9.2.2 | yes | yes | `leap` |

Host class rule: `leap` when the `resolved` hostname equals the hostname of any `registry` URL given by `--leap-host <host>` (repeatable) or `leap.registryHosts` in `nexus.config.json`; the fixture's tests pass `--leap-host leap.example.invalid`. `public-npm` for `registry.npmjs.org` and `registry.yarnpkg.com`; `other` for any other host; `unknown` when `resolved` is absent. Without any configured LEAP host, every non-public host is `unknown` (never assumed to be LEAP; ASSUMPTION A-09).
