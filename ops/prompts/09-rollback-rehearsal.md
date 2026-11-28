# 09 Rollback rehearsal checklist

Phase: PLAYBOOK Phases 16 and 17. Gate: G7 (release manager). The agent drafts the checklist; **people rehearse it**. The agent has no deploy access and must not get any.
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{BRANCH}}`, `{{FROM_MAJOR}}`, and the facts from operations below.

PLAYBOOK rule: **rollback restores a pair: the previous artifact and the Node `{{FROM_MAJOR}}` runtime it was built for.** A Node 24
artifact cannot be assumed to run on the old Node. Keep both, and the process-manager config. Do not remove the old Node until every
application and rollback need is assessed.

## Human inputs (operations fills; do not let the agent guess)

| Item | Answer |
| --- | --- |
| Previous artifact: where it is stored, how it is identified (image tag, build number, checksum) | |
| Old Node runtime location on each host, or the base image tag | |
| Process manager (systemd, PM2, container platform) and where its config lives | |
| Who may invoke rollback; triggers (error rate, latency, failed health check) | |
| Database/message schema changes in this release (yes/no; if yes: backward compatible?) | |
| Traffic switching method and the success checks | |
| Hosts' glibc version and OS decision (Phase 3), recorded in the ticket | |

## Prompt (paste)

```text
Draft the rollback plan and the rehearsal checklist for {{SERVICE_NAME}} (Node 24 release, rollback to Node {{FROM_MAJOR}}).
Read-only for the repository. Write only into {{EVIDENCE_DIR}}/09-rollback/. Follow CLAUDE.local.md. You cannot and must not deploy,
connect to hosts, or run the rollback.

Operations inputs (verbatim): <paste the filled table>

Step 1. From git and the evidence only, record in 09-rollback/rollback-facts.md:
        - commits on {{BRANCH}} that are the Node 24 change (ids, subjects) via git log --oneline <base>..HEAD
        - register rows with rollbackImpact other than "revert commit": quote id and text
        - dependency groups whose NEW versions exclude Node {{FROM_MAJOR}} (from 05-dependencies/*/lockfile-diff-review.md):
          these make the new artifact unable to run on the old runtime
        - declared runtime in Dockerfile / .nvmrc / engines / CI as file and line only (the base image or CI may need to keep
          building the old Node during the rollback window: say what you see; do not edit anything)
        Mark every missing fact "unknown: ask <role>".
Step 2. Write 09-rollback/rollback-plan.md using ONLY the operations inputs and Step 1: what is rolled back (artifact + runtime pair),
        triggers and who decides, order of steps, data/message compatibility, traffic switching, success checks.
        Leave a line "OWNER TO FILL" wherever an input is missing. Do not invent hosts, commands, or thresholds.
Step 3. Write 09-rollback/rehearsal-checklist.md from templates/rollback-record.md: every step with an empty "result", "time taken",
        "who", "evidence file" field. Include these checks as items (people tick them): old artifact retrievable and checksum matches;
        old Node present on target and service account finds it (version managers often fail under systemd); process-manager config
        for the old runtime present; start with old runtime on a non-production host; health checks pass; message and DB compatibility
        confirmed by the owner; load-balancer idle/keep-alive timeouts confirmed against old and new runtimes (confirm values with
        operations); rollback timing recorded; Node {{FROM_MAJOR}} removal NOT done.
Step 4. List open questions in 09-rollback/open-questions.md.
Do not mark any rehearsal item done. Stop and wait.
```

## Expected outputs

`09-rollback/rollback-facts.md`, `rollback-plan.md`, `rehearsal-checklist.md`, `open-questions.md`. No result fields filled by the agent.

## Stop conditions

- Operations inputs missing for the artifact or the old runtime: the plan is incomplete; say so.
- Anyone asks the agent to run deploy or host commands.

## Human must approve (G7)

The release manager and operations rehearse on a pre-production environment (PLAYBOOK Phase 17), fill the record, and sign.
The agent's draft is not evidence of a rehearsal.
