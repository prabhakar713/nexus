# Change ticket: Node.js upgrade to 24 (DRAFT TEMPLATE)

Fill before any work (PLAYBOOK Phase 0). The ticket system of the bank is authoritative; this is the content to put in it.

| Field | Value |
| --- | --- |
| Ticket id | |
| Service name and repository | |
| Service owner / domain owner / security / QA / operations / release manager (names) | |
| Current Node major (runtime declared in `engines`, `.nvmrc`, Dockerfile, CI, hosts) | 14 / 16 / 18 / 20 / 22 |
| Target | Node 24 (supported product target). Any other target (for example 26) needs a separate decision |
| Direct jump or intermediate hops (human decision) | |
| Start / planned end | |
| Environments in scope | dev / QA / UAT / pre-prod / production |

## Approvals required before work (tick and attach evidence)

- [ ] Service owner approves the change and the time box.
- [ ] Security approves use of the Claude deployment for **this** service's source code (account type, provider, retention, telemetry settings). Reference: `OPEN-QUESTIONS.md` Q1 to Q5.
- [ ] The list of what may never be sent to the assistant is recorded (secrets, keys, customer data, real account numbers, production logs).
- [ ] A sandbox for build and tests exists: synthetic or masked data only, no production network paths.
- [ ] Approved npm registry, Node distribution source and install-script policy recorded.
- [ ] Moderne licence status recorded if the OpenRewrite/Moderne lane is considered (PLAYBOOK Phase 0 item 3). Not used by this kit.
- [ ] Approval (or refusal) for official `@nodejs` codemods that download code with `npx` (PLAYBOOK Phase 0 item 5). The kit's settings deny `npx`.

## Scope and exclusions

- In scope: runtime upgrade to Node 24, the code and dependency changes the findings require, CI building both versions during the rollback window.
- Out of scope unless separately approved: OS or architecture change, TypeScript major/target/module change, business logic change, new features.

## Risk register (initial; update from the finding register)

| Risk | Source | Mitigation | Owner |
| --- | --- | --- | --- |
| Host glibc below 2.28 | PLAYBOOK Phase 3 / KB-016 | OS upgrade as a separate release | operations |
| Weak keys/certificates under OpenSSL 3.5 level 2 | KB-010 | inventory, reissue | security |
| `createCipher` removal (if source <= 21) | KB-007 | security-owned redesign | security |
| | | | |

## Rollback

Pair: previous artifact + old Node runtime (see `rollback-record.md`). Rollback owner and triggers: ______

## Evidence

Folder: `______` (outside the repository). Layout: `evidence-folder-layout.md`.

## Closing

Certification by the service owner (PLAYBOOK Phase 18) with the evidence summary attached.
