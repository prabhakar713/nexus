# Prompts: one per playbook phase (DRAFT)

Ready-to-paste prompts for Claude Code (VS Code extension or terminal) when migrating ONE service from Node
14, 16, 18, 20 or 22 to Node 24 with NEXUS. They follow `nexus/docs/PLAYBOOK.md`. Nothing here was run against a
real service. The commands they name were checked against `nexus/src/cli/index.ts`, but not executed (no Node.js
runtime was available to the author).

## Use order

| Prompt | Playbook phase | Gate it ends at (see `claude-setup/CLAUDE.service.md`) | Changes files in the service repo? |
| --- | --- | --- | --- |
| `00-session-start.md` | before Phase 0/1 | G0 | no |
| `01-discovery.md` | 1 (and 3 inputs, 4 inputs) | G2 | no |
| `02-baseline-old-node.md` | 6 | G1 | no |
| `03-apply-safe-recipes.md` | 8 to 10 (existing-tool lane) | G3 | yes, after approval |
| `04-fix-one-finding.md` | 10 and 12 (one finding per run) | per finding | yes, one commit per finding |
| `05-dependency-upgrade-group.md` | 11 | G4 per group | yes, one group per run |
| `06-certificate-key-inventory.md` | 6 (OpenSSL 3 item) | G5 | no |
| `07-validate-node24.md` | 13 to 15 | G6 | no (reports only) |
| `08-evidence-summary.md` | 18 | certification input | no |
| `09-rollback-rehearsal.md` | 17 | G7 | no (checklist; human rehearses) |
| `10-reviewer.md` | any diff, before each commit batch | reviewer sign-off | no (read-only) |

Typical order: 00, 01, 06 (can run beside 02), 02, 03, then 04 repeatedly, then 05 per group, then 07, 09, 08.
Run 10 on every batch of changes before the engineer approves it.

## Placeholders

Replace before pasting. The prompts name each one at the top.

| Placeholder | Example | Meaning |
| --- | --- | --- |
| `{{SERVICE_NAME}}` | `payments-api` | |
| `{{SERVICE_DIR}}` | `C:\w\projects\payments-api` | the repo Claude Code is opened in |
| `{{EVIDENCE_DIR}}` | `C:\w\evidence\payments-api` | outside the repo (same layout as the NEXUS VDI guide) |
| `{{NEXUS}}` | `nexus.cmd` (bundle folder on PATH) or `./nexus.sh` | launcher with its own Node 22.12+ |
| `{{TICKET}}` | `CHG0012345` | change ticket |
| `{{FROM_MAJOR}}` | `16` | Node major the service runs today |
| `{{BRANCH}}` | `node24/CHG0012345` | working branch |

## Rules every prompt shares

- Inputs are things the human knows and the agent must not guess. A prompt tells the agent to ask when one is missing.
- Outputs go to `{{EVIDENCE_DIR}}` using `templates/evidence-folder-layout.md`. Outputs contain file paths and line numbers,
  never source lines, never secrets, never real data.
- Every prompt has stop conditions. A stopped run is a good result.
- Every prompt names what the human must approve. The agent does not approve its own work.

## Turning a prompt into a slash command (optional, CONFIRMED-FACTS D1)

Custom commands are Markdown files in `.claude/commands/` (project) or `~/.claude/commands/` (user). Put them in the
**user** folder so the service repo is not modified. Save the prompt body as `~/.claude/commands/nexus-01-discovery.md` with:

```markdown
---
description: NEXUS discovery (read-only) for the current service
disable-model-invocation: true
---
<prompt body here; use $ARGUMENTS where the prompt says {{...}}>
```

`$ARGUMENTS` is replaced by what you type after the command name. `disable-model-invocation: true` keeps the model from
starting it on its own (key seen on the skills page; **verify** it is honoured for command files on the installed version).
Without commands, copy-paste works the same.
