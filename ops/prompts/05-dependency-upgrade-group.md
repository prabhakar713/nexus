# 05 Dependency upgrade: ONE group at a time

Phase: PLAYBOOK Phase 11 (and Phase 4 inputs). Gate: G4 per group (engineer; security for crypto, identity and native groups).
Inputs: the group card below, `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{BRANCH}}`, `{{TICKET}}`, `{{FROM_MAJOR}}`.
Preconditions: G2 done; baseline recorded (G1); clean tree on `{{BRANCH}}`; the human has read the changelogs.

Groups follow the PLAYBOOK order: toolchain (TypeScript, `@types/node`, bundlers) → test tools → HTTP stack → database and
messaging drivers → crypto and identity → observability (APM). Never use `npm update` as a strategy; never upgrade "everything".

## The group card (human fills; the agent never chooses versions)

| Field | Value |
| --- | --- |
| Group name | |
| Packages and exact target versions | `name@x.y.z` one per line |
| Why each version (changelog or release-notes link the human read) | |
| Node 24 support evidence per package (engines field, release notes, vendor page) | If none: "confirm", and the package is NOT in this run |
| Native addon or install script? (from `deps.json`) | |
| Approved registry for this install | |
| Install flags allowed | `--ignore-scripts` yes/no, decided by security |
| Security approver for this group | name, required for crypto/identity/native/drivers |

Watchlist from the PLAYBOOK (treat as high risk until proven, never upgrade without the card): database drivers (Oracle, DB2,
SQL Server, PostgreSQL), IBM MQ and native Kafka clients, PKCS#11/HSM bindings, `node-forge`, JOSE/JWT, SAML/XML-signature,
SOAP clients, `ssh2`/SFTP, gRPC, bcrypt/sharp/canvas/sqlite3 and other node-gyp packages, APM agents, TypeScript and test tooling.

## Prompt (paste with the card filled in)

```text
Dependency group for {{SERVICE_NAME}}: <group name>. One group only. Follow CLAUDE.local.md.
Branch {{BRANCH}}, clean tree required (check first).

Card:
<paste the filled table>

Step 1. Read 01-discovery/deps.json and the dependency entries for ONLY these packages. In {{EVIDENCE_DIR}}/05-dependencies/<group>/plan.md
        list: package, current version, target version (from the card), declared engines of the CURRENT version, any
        native/install-script hint NEXUS reported, peer-dependency notes if visible in the lockfile. Do not fetch anything.
        Mark "confirm" wherever the card gives no evidence.
Step 2. Stop here and show me plan.md. I will tell you "go" with the exact install command I approve.
        (Do not run npm install, npm update or npm audit fix on your own.)
Step 3. After my "go": run exactly the command I give (for example: npm install --ignore-scripts name@x.y.z). It changes
        package.json and the lockfile. Save output to 05-dependencies/<group>/install.log; log it in commands.csv.
Step 4. Run git diff --stat. It must show only package.json, package-lock.json (and nothing else). Then write
        05-dependencies/<group>/lockfile-diff-review.md:
          - every package whose version changed: name, from, to (direct vs transitive)
          - any changed "resolved" host (registry URL host) - paths/hosts only, flag every one
          - any changed "integrity" with an unchanged version - flag
          - new install scripts or new native packages that appeared (from {{NEXUS}} deps {{SERVICE_DIR}} --target 24 --audit-log
            {{EVIDENCE_DIR}}/nexus-audit.jsonl saved to deps-after.json)
          - engines of the NEW versions that exclude Node {{FROM_MAJOR}} (this makes the artifact unrunnable on the old Node: rollback impact)
        Also {{NEXUS}} sbom {{SERVICE_DIR}} --out {{EVIDENCE_DIR}}/05-dependencies/<group>/sbom-after.json
Step 5. Run the tests I name, on the Node I name (I will switch Node myself between runs). Record results next to the baseline
        in 05-dependencies/<group>/test-results.md. "not run" if I did not name a test.
Step 6. If everything passed and I say "commit": git add package.json package-lock.json ; git commit -m "<TICKET>: deps <group>".
        Update the register: rollbackImpact must say whether the artifact still runs on the old Node.
If a test fails, stop. Do not edit code to fix it; report which test and which package change is the likely cause, as a hypothesis.
```

## Expected outputs

`05-dependencies/<group>/plan.md`, `install.log`, `lockfile-diff-review.md`, `deps-after.json`, `sbom-after.json`,
`test-results.md`, and one commit for the group. Register updated.

## Stop conditions

- No Node 24 evidence for a package: it is dropped from the run.
- Any `resolved` host changes, or an integrity hash changes with the same version.
- New install scripts or native addons appear that the card did not list.
- Diff touches anything other than `package.json` and the lockfile.
- A major version jump of a watchlist package without a security approver name.
- Registry/proxy/certificate errors during install: record, do not alter `.npmrc` or registry settings, ask.

## Human must approve (G4)

The card before the run; the exact install command at Step 2; security for crypto, identity, drivers and native groups;
the commit after the reviewer prompt (`10-reviewer.md`) has looked at the lockfile diff.

## Notes

- `npm audit` and `npm view` contact the registry; they are not in the allow list. If the group needs them, the human runs them.
- Keep CI building on the old and the target Node until the rollback window closes (PLAYBOOK Phase 8-12). This prompt does not edit CI.
- npm 6 to 7+ lockfile format changes (v1 to v2/v3) rewrite the whole lockfile. That is a *separate* commit with its own review, never
  mixed into a package group. Whether the install actually rewrites the format depends on the npm version the human uses: **confirm**.
