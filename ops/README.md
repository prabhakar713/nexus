# NEXUS + Claude Code operating kit for Node 14/16/18/20/22 to Node 24

Status: **adopted into the repository in T31 (2026-11-28), still unproven on a real VDI.** What was actually run when it was adopted, on Node 24.22.3 on macOS:
the guard hook self-test (35 cases; the draft said 36, the script has 22 block and 13 allow cases) and its stdin/exit-code behaviour, the audit hook's output, and the five synthetic fixtures against NEXUS (see `test/ops-kit.test.ts` and `test/fixtures-services.test.ts`).
What was NOT run: Claude Code itself with these settings, hooks inside Claude Code, the VS Code extension, a Windows VDI, any real service. Every Claude Code configuration fact is listed with its source page and a status in
`claude-setup/CONFIRMED-FACTS.md` and was not re-checked in T31; items not confirmed are marked and collected in `OPEN-QUESTIONS.md`.

The runbooks and prompts were written against NEXUS as it stood before T26 to T30 (11 detect rules, 5 recipes). They name rules and recipes of that time. Where they disagree with `docs/`, `nexus detect`, `nexus plan` or `nexus recipes`, those win: re-run `nexus plan` on the real checkout and read `docs/KNOWLEDGE-BASE.md`.

## What this is

A set of files that let a bank's engineers upgrade one Node.js service at a time to Node 24 with the NEXUS engine, using Claude Code in VS Code on a company VDI, under
the playbook's gates. NEXUS finds and (for a few safe patterns) rewrites; Claude Code drafts, explains, fixes one finding at a time and writes the evidence; **people approve every gate**.

## Layout

```text
ops/                              (this folder; the fixtures are in ../test/fixtures-services/)
  README.md                       this file
  OPEN-QUESTIONS.md               what the bank must decide or confirm
  (CLAUDE.md for the NEXUS repo itself is at ../CLAUDE.md)
  claude-setup/
    CLAUDE.md                     memory file for the NEXUS repo (imports AGENTS.md, restates the Cursor-only security rules)
    CLAUDE.service.md             session rules for a SERVICE repo being migrated (template with placeholders)
    settings.example.json         conservative .claude/settings.json for the NEXUS repo
    settings.service.example.json same idea for a service repo (NEXUS launcher placeholder)
    SETTINGS-EXPLAINED.md         every rule explained, known limits, deviations from the brief, a 15-minute test
    managed-settings.example.json for the VDI administrator
    MANAGED-SETTINGS-NOTE.md      what an admin must decide and deploy
    CONFIRMED-FACTS.md            fact -> source URL -> CONFIRMED / PARTIAL / UNCONFIRMED
    hooks/                        guard-bash.mjs (PreToolUse), audit-log.mjs (PostToolUse), hooks.fragment.json
    agents/nexus-diff-reviewer.md read-only reviewer subagent
  prompts/                        README + 00 to 10: one paste-ready prompt per playbook phase
  runbooks/                       COMMON.md + 14-to-24, 16-to-24, 18-to-24, 20-to-24, 22-to-24
  templates/                      change ticket, evidence folder layout, finding register header, approval and rollback records, daily status, what may leave the VDI
```

## Adopting it (suggested order)

1. **Security and legal first.** Answer OPEN-QUESTIONS Q1 to Q8. Until Q1 is answered in writing, no service source goes into any prompt.
2. **Pilot on a throwaway VDI** with the synthetic fixtures: install the managed file if the admin approves it (`MANAGED-SETTINGS-NOTE.md`), the user-level settings, and the hooks;
   run the "test the rules" steps in `SETTINGS-EXPLAINED.md`; run `node claude-setup/hooks/guard-bash.mjs --self-test`; run NEXUS `doctor` and `detect` on a fixture and reconcile its `EXPECTED.md`.
3. **Prepare one real service:** change ticket (`templates/change-ticket.md`), evidence folder (`templates/evidence-folder-layout.md`), `CLAUDE.service.md` saved as `CLAUDE.local.md` with
   placeholders filled, `settings.service.example.json` saved as `.claude/settings.local.json` with `REPLACE-NEXUS-LAUNCHER` replaced. Add both file names to `.git/info/exclude`.
4. **Check the repo before you start.** If a service repo already contains `.claude/`, `CLAUDE.md`, `AGENTS.md` or hooks, a second person reads them first (CONFIRMED-FACTS C9: print mode skips the trust dialog).
5. **Run the prompts in order** (`prompts/README.md`): 00, 01, 06, 02, 03, 04 (repeat), 05 (per group), 07, 09, 08; run 10 after each batch of changes. Follow the runbook for the service's Node major.
6. **Start Claude Code in the service folder** with the evidence folder added: `claude --add-dir "<EVIDENCE_DIR>"` (VS Code integrated terminal or the extension if it is configured to do the same; see Q16). Do not use `--bare`, `acceptEdits`, `auto` or `bypassPermissions`.
7. **Never push, merge or deploy from the session.** Release is the bank's normal process.

## Where NEXUS documents and Claude Code disagree (read before relying on either)

| NEXUS text | What Claude Code actually does | Consequence in this kit |
| --- | --- | --- |
| `AGENTS.md` is "read this first" | Claude Code reads `AGENTS.md` only when no `CLAUDE.md` exists; with a `CLAUDE.md` you must import it with `@AGENTS.md` (A5) | `CLAUDE.md` starts with `@AGENTS.md` |
| `.cursor/rules/` "always apply" (`alwaysApply: true`) | Not a Claude Code memory source. `/init` can migrate Cursor rules once (A6, partly inference). `.claude/rules/` honours only a `paths` field (A7) | The security and banking rules are restated in `CLAUDE.md`; edits to `.cursor/rules` must be copied by hand (drift risk) |
| "Hard rules … a violation is a defect" | `CLAUDE.md` and `AGENTS.md` are context, not enforcement; permission rules are enforced by Claude Code, not by the model (A2, B18) | Settings deny rules and a hook carry the enforcement; instructions only shape behaviour |
| Hard rule 6: "No network. Only `npm ci`" | The assistant itself needs the model provider's API; there is no offline mode (G1). Claude Code also has `WebFetch`/`WebSearch` and update/telemetry traffic (G5, G6) | "No network" is applied to what the *agent runs*: web tools denied, curl/wget/npx denied, telemetry off by managed settings; the provider connection is a bank decision (Q1, Q4) |
| "Never read `.env`, keys" | A `Read` deny rule stops Claude's file tools and recognised file commands only; any program it runs (tests, `node script.js`, `grep -r`) can still read the file (B8). Bash deny patterns are not a security boundary (B6) | The kit does not allow `Bash(node *)`; it adds a guard hook; certificate inspection goes through `nexus certs`; real protection still needs a sandbox and account limits (Q13) |
| NEXUS CLI contract: `--write` only on a clean tree | True of NEXUS; Claude Code has its own rules for edits | Settings make `--write` an *ask*; `--force`, `--commit`, `--branch` are denied |
| "Commit with a message of the form `T07: …`; do not push" | Claude Code adds a `Co-Authored-By` trailer to commits by default and has built-in commit guidance (I1, I2) | Not changed; reported by the reviewer prompt; decision in Q10 |
| VDI guide: "NEXUS runs on its own Node, never on the service's old Node" | Claude Code's shell tool and hooks use whatever `node` is on PATH in that terminal (the service's old Node) | Hooks are written to run on Node 14 syntax; NEXUS is run through its launcher (own Node) |
| VDI guide: output redirection with `Set-Content -Encoding utf8` | The agent's PowerShell commands and redirects prompt each time; no allow rule covers them | Prompt 01 offers Mode A (human runs commands) and Mode B (approve each redirect) |
| PLAYBOOK Phase 7: official `@nodejs` codemods via `npx`; OpenRewrite via Moderne CLI | `npx` runs downloaded code and is not stripped as a wrapper by permission rules (B5) | `npx` is denied; a person runs approved codemods in a sandbox. The kit does not cover the Moderne lane |
| `AGENTS.md`: "Requires Node.js 22.12 or newer" for NEXUS | Claude Code is unaffected, but the VS Code extension and the terminal CLI have their own install requirements (E4) | Check both on the VDI image |

## What the kit does not do

- It does not make an AI assistant safe to point at banking code by itself. The controls are layered: approvals, deny rules, a hook, a human at every gate, and the bank's own data-handling decision.
- It does not run anything on hosts, deploy, change CI, or approve itself.
- It does not cover load testing, banking-regression scenarios, SCA/SAST or the Moderne/OpenRewrite lane; those stay with the owners named in the PLAYBOOK.
- It does not claim more NEXUS output than was run. The fixture expectations were run and reconciled in T31 (section 0 of each `EXPECTED.md`). The command forms in the runbooks and prompts were derived by reading source and must be confirmed on the VDI.

## Known gaps and caveats

- `hooks/guard-bash.mjs`: its logic (35 self-test cases: 22 block and 13 allow) and its stdin and exit-code behaviour (exit 2 blocks, 0 allows, fails closed on bad input) were run under Node 24 in T31. It was NOT run inside Claude Code. `hooks/audit-log.mjs`: its output file and the rule that it records sizes, never content, were run under Node 24; also not inside Claude Code.
- Windows path matching in permission rules, hook exit-code data, OpenTelemetry, gateway settings: see `OPEN-QUESTIONS.md` "Items I could not confirm".
- Runbooks copy the NEXUS knowledge base as of 2026-11-28 and the rules and recipes as they stood before T26; re-run `nexus plan` on the real checkout.
- The fixtures' `EXPECTED.md` files started as predictions from reading `rules.ts`. In T31 they were run and reconciled (section 0 of each file).
