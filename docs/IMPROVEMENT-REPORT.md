# NEXUS Adversarial Review & Improvement Report

Date: 2026-11-28  
Scope: `nexus/` codebase (including newly added `test-gen`, `--format pretty`, `--format full-html`, and `compare-report`), verified on macOS arm64 (`Node v24.22.3`).  
Note on `STEP 0`: `npm run verify` failed at `npm ci` due to offline sandbox (`ENOTFOUND registry.npmjs.org`). `npm run build` (`tsc -p tsconfig.json`) exited `0`. Full `vitest run` against restored local `node_modules` ran **149 test files: 147 passed, 2 failed (`3,792 passed, 33 skipped`)**, where `test/typescript-entry.test.ts` failed because the offline snapshot `node_modules` had `typescript@7.0.2` instead of `6.0.2`.

---

## 1. Scorecard (1 to 5)

| Area | Score | Evidence Summary |
|---|---|---|
| **A. Correctness** | **4 / 5** | **FACT:** Aliased `.mjs` named imports (`import { isArray as ia }`), `.tsx`/`.jsx` files, BOM/CRLF, and shadowed globals all handled cleanly in probes and 3,792 passing tests; gaps remain for `util.isError` and unknown-arg `new Buffer(x)` which stay `REVIEW`. |
| **B. Coverage** | **4 / 5** | **FACT:** `plan --from 14 --to 24` evaluates all majors (`majorsWithoutEntries: []`, `unresearchedMajors: []`, 92 entries); 2 entries (`KB-052`, `KB-109`) remain `second-hand`. |
| **C. Safety** | **4 / 5** | **FACT:** `detect`, `report`, `run`, `test-gen`, and `full-html` (`connect-src 'none'`) enforce snippet-free output and `resolveOut`; however `writeCompareReport` in `src/commands/report.ts` currently bypasses `resolveOut`. |
| **D. Stability** | **3 / 5** | **FACT:** macOS arm64 + Node `24.22.3` is stable, but Windows PowerShell, UNC paths, VDI limits, and Docker validation remain untested (`T14` `BLOCKED`). |
| **E. Usability** | **4 / 5** | **FACT:** `--format pretty`, `full-report.html`, `findings.sarif`, and `test-gen` greatly improve DX, but `docs/SPEC.md` and `docs/OPERATOR-GUIDE.md` do not yet document the newest commands (`test-gen`, `compare-report`, `full-html`, `pretty`). |
| **F. Enterprise Gaps** | **3 / 5** | **FACT:** Per-service reporting, SARIF, and Compare HTML exist, while Fleet HTML Dashboard (`T70`), Executive One-Pager (`T77`), and golden corpus (`E03`) are not yet built. |
| **G. Agent Operability** | **4 / 5** | **FACT:** `AGENTS.md`, `.cursor/rules/`, and `docs/TASKS.md` are clear and deterministic, though `test/error-catalogue.test.ts` flags 56 unmatched thrown literals across newer modules. |
| **H. Dependencies & Supply Chain** | **3 / 5** | **FACT:** Runtime dependencies (`commander`, `fast-glob`, `semver`, `ts-morph`, `yaml`, `zod`) are lean and pinned, but `npm ci` fails offline without a pre-populated cache/tarball mirror and snapshot `typescript` version drifted (`7.0.2` vs `6.0.2`). |

---

## 2. Ranked Improvement List

| ID | Area | Severity | Finding | Reproduction | Proposed Fix | Test to Add | Effort | Evidence |
|---|---|---|---|---|---|---|---|---|
| **IMP-01** | C. Safety | **blocker** | `writeCompareReport` in `src/commands/report.ts` writes `compare-report.html` using `mkdirSync(out)` without calling `resolveOut` (allowing writes to sensitive paths or inside a project). | Call `nexus compare-report --before a.json --after b.json --out ~/.ssh` or inside a repo. | Validate `outDir` via `resolveOut(outDir, { kind: 'dir', projectDirs: [] })` and refuse symlinks/sensitive paths. | `test/html-report.test.ts`: assert `writeCompareReport` refuses `~/.ssh` and symlinked `--out`. | **S** | **FACT** (code inspection) |
| **IMP-02** | D. Stability | **high** | Windows VDI execution (`T14`), `vscode://` protocol links in `full-report.html`, and `cmd.exe` quoting remain unverified on Windows. | Check `docs/VERIFICATION.md` and `docs/TASKS.md` (`T14 BLOCKED`). | Run `npm run verify` and manual VDI protocol checks on Windows 10/11 VDI + Edge/Chrome. | CI matrix workflow on `windows-latest` + manual VDI checklist. | **L** | **FACT** (`VERIFICATION.md`) |
| **IMP-03** | A. Correctness | **high** | `REVIEW` / `UNPROVEN` sites (`util.isError`, `new Buffer(str)`, `util._extend` multi-arg, `fs.truncate(fd)`) leave pilot service broken on Node 24 without a guided fixer. | Run `nexus run` on `pilot/payments-service-node14` then `npm run test:unit` on Node 24 (`util.isError` fails). | Add `nexus fix --interactive` to walk developers through `REVIEW` sites one-by-one with local confirmation. | `test/fix.test.ts` confirming `new Buffer(str)` → `Buffer.from(str)` and `util.isError` → `instanceof Error`. | **M** | **FACT** (pilot run) |
| **IMP-04** | H. Supply Chain | **high** | `npm run verify` requires network (`npm ci`) and fails in air-gapped environments; local snapshot `typescript` (`7.0.2`) mismatches `package.json` (`6.0.2`). | Run `npm run verify` in offline sandbox (`ENOTFOUND registry.npmjs.org`). | Add `--offline` / `--prefer-offline` fallback or a local `.npm-cache` verification mode in `scripts/verify.mjs`. | Smoke test running `verify.mjs --offline` with pre-populated `node_modules`. | **S** | **FACT** (ran `verify`) |
| **IMP-05** | E. Usability | **medium** | `docs/SPEC.md` and `docs/OPERATOR-GUIDE.md` do not document `nexus test-gen`, `nexus compare-report`, `--format full-html`, or `--format pretty`. | Search `docs/SPEC.md` for `test-gen` or `full-html` (0 matches). | Document all four in `docs/SPEC.md`, `docs/OPERATOR-GUIDE.md`, and `README.md`. | Extend `test/docs.test.ts` to assert every CLI subcommand appears in `docs/SPEC.md`. | **S** | **FACT** (doc check) |
| **IMP-06** | B. Coverage | **medium** | Two KB entries (`KB-052`, `KB-109`) in `plan --from 14 --to 24` are still marked `second-hand`. | Run `nexus plan --from 14 --to 24` and filter `evidence === 'second-hand'`. | Verify both against official `nodejs.org` release notes / deprecations page and update `data/knowledge-base.json`. | `test/kb.test.ts` asserting `KB-052` and `KB-109` have `evidence: 'verified'` and official URLs. | **S** | **FACT** (ran `plan`) |
| **IMP-07** | F. Enterprise | **medium** | No Fleet HTML Dashboard (`T70`) or Executive One-Pager (`T77`) yet; `nexus fleet` outputs CLI/JSON only. | Check `src/commands/fleet-read.ts` (no HTML output). | Implement `nexus fleet report` generating `fleet.html` and `executive.html` from `fleet.json` (`connect-src 'none'`). | `test/fleet-html.test.ts` verifying deterministic HTML and zero-network CSP. | **L** | **INFERENCE** |
| **IMP-08** | A. Correctness | **medium** | `nexus test-gen` generates `public-export` loadability checks, not input/output behavioral snapshots for exported functions. | Run `nexus test-gen` on a library module and inspect `characterization.exports.test.mjs`. | Add optional `--with-samples` / JSDoc-inferred smoke assertions for pure exported functions. | `test/test-gen.test.ts` verifying generated export assertions run under `node --test`. | **M** | **FACT** (code inspection) |
| **IMP-09** | G. Operability | **low** | `test/error-catalogue.test.ts` reports 56 unmatched thrown string literals across `doctor-v2.ts`, `fleet-read.ts`, `memory.ts`, `open.ts`, `org.ts`, `selftest.ts`, and `upgrade/engine.ts`. | Run `vitest run test/error-catalogue.test.ts`. | Map those literals to `NX-E*` codes in `src/core/error-catalogue.ts`. | Tighten `test/error-catalogue.test.ts` so `unmatched` list is empty. | **M** | **FACT** (ran test) |
| **IMP-10** | C. Safety | **low** | `test-gen` embeds `path.resolve(projectDir, e.file)` (absolute local path) inside `characterization.exports.test.mjs`. | Inspect `buildExportsTestScript` in `src/commands/test-gen.ts`. | Compute relative path from `outDir` to `projectDir` via `path.relative(outDir, ...)` so generated tests are portable across machines. | `test/test-gen.test.ts` asserting no absolute host home path appears in `characterization.exports.test.mjs`. | **S** | **FACT** (code inspection) |

---

## 3. Things That Look Fine But Are Untested
1. **Windows 10/11 VDI & PowerShell 5.1 / cmd.exe**: `T14` is `BLOCKED`; `vscode://` link launching in Edge/Chrome under `AutoLaunchProtocolsFromOrigins` is unverified.
2. **Docker validation (`nexus validate --provider docker`)**: Docker is not installed/running in this environment.
3. **Full pilot `npm test` (API/server tests)**: `test/api/*` in `payments-service-node14` failed with `EPERM 127.0.0.1` inside the sandbox because binding local ports is restricted.
4. **Real bank microservice & LEAP registry**: Only synthetic services (`fixtures/sample-service`, `pilot/payments-service-node14`) have been tested.
5. **Node.js 26 as NEXUS runtime**: Tested on `Node v24.22.3` only.

---

## 4. Questions Only a Human Can Answer
1. **Windows VDI access**: Which Windows runner or VDI machine should be used to unblock `T14` and test `vscode://` links in `full-report.html`?
2. **Target LTS policy**: Confirm whether Node 24 (Maintenance LTS) or Node 26 (Active LTS) is the target for the first production wave (`OPEN-ITEMS.md` #10).
3. **Legacy `crypto.createCipher` tokens (`H11`)**: What is the approved bank key-derivation / re-encryption migration strategy for legacy encrypted tokens in the pilot service?
4. **Interactive fixer (`IMP-03`)**: Should `nexus fix --interactive` be allowed to rewrite `REVIEW` sites only with explicit `--write` + clean git tree?

---

*Stopping here per STEP 1. Reply with the approved `IMP-##` IDs to begin STEP 2.*
