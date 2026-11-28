# Proposed synthetic fixtures (DRAFT)

Five small, **synthetic** Node.js services, one per source major, for practising the kit and, later, for NEXUS golden tests.
No real data, hostnames, keys or certificates. The only secret-like value is the obviously fake string
`synthetic-passphrase-not-real` (node14 fixture). They are **proposals**: nothing here was added to `nexus/`, and nothing was run
(no Node.js runtime was available to the author). Each `EXPECTED.md` was derived by reading `nexus/src/detect/rules.ts`; the first job
for whoever adopts them is to run `nexus detect` and reconcile any difference.

| Folder | Declares | Lockfile | Expected findings | NEXUS rules exercised |
| --- | --- | --- | --- | --- |
| `service-node14/` | Node 14, npm 6 (`.nvmrc`, engines, `node:14-alpine`, CI matrix 14.x) | v1 | 11 | R001 x2, R002, R003, R004, R005, R006, R007, R008, R009, R011 |
| `service-node16/` | Node 16 | v2 | 9 | R001 x2, R003, R004, R005, R007, R009 x3 |
| `service-node18/` | Node 18 | v3 | 7 | R001 x2, R003, R005, R009, R010 x2 |
| `service-node20/` | Node 20, `"type": "module"` | v3 | 7 | R001, R002, R003, R004, R005, R007, R010 |
| `service-node22/` | Node 22 | v3 | 9 | R002, R003, R004, R005, R006, R007, R008, R009, R011 (+ a `with` negative control for R010) |

Between them all eleven rules NX-R001..NX-R011 are reported at least once. Each fixture also has **negative controls** (lookalikes that must not be
reported) and a section "Items present in the code that NO current rule covers" (for example `new Buffer()`, `process.binding`, `fs.rmdir` recursive,
`dirent.path`, `fs.truncate` on a descriptor, `res.writeHeader`, unhandled rejections, keep-alive). Those are the gap list for future rules or for human checks.

## How to use

1. Copy one fixture to a scratch folder **outside** this repository and make it a git repo with a clean tree (NEXUS refuses `--write` otherwise):
   `git init`, `git add .`, `git commit -m "fixture"`.
2. Run `nexus detect <dir>` and compare with the CSV block in `EXPECTED.md` as a **set** (order is not asserted).
3. Run `nexus run <dir> --recipe <id>` (dry run) and compare with the "Recipes that should apply" table; the entries marked **confirm** are the interesting ones.
4. Practise the prompts in `../prompts/` against the scratch copy before a real service: discovery, baseline, recipes, one finding, reviewer. Test rules with
   `../claude-setup/SETTINGS-EXPLAINED.md` ("Test the rules before trusting them").
5. Never put real code into these folders.

## Baseline behaviour

`npm test` in each fixture runs a small smoke test with **no dependencies** (so `npm ci` does not need a registry; the lockfiles list no packages). Some smoke
tests are expected to pass on the old Node and **fail** on Node 24; that is intended (details in each `EXPECTED.md`, section "Baseline behaviour").

## Limits

- Line numbers in the EXPECTED files refer to the files as written. If a fixture is reformatted they move.
- The fixtures do not contain keys or certificates: even fake PEM blocks trip secret scanners. To test `nexus certs`, generate throwaway keys inside a scratch folder at test time.
- They do not include a real HTTP service listening on a port; smoke tests exercise functions only.
