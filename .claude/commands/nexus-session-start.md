---
description: Start a NEXUS session. Read the session parameters, run doctor, print the gates, then stop.
argument-hint: [service-dir]
---

Start a NEXUS migration session. Do only the steps below, then stop and wait for me.

Service folder (blank means the current folder): $ARGUMENTS

1. Read the session rules: `CLAUDE.local.md` in a service repo, `CLAUDE.md` in the NEXUS repo. Print the session parameters you find (service, source Node major, ticket, evidence folder, memory folder, fleet folder). If one is missing or still shows a placeholder in angle brackets, say which one and ask me. Do not guess a path.
2. Run `git status` and `git branch --show-current`. Report whether the tree is clean and which branch you are on. Do not change either.
3. Run the NEXUS `doctor` command with the launcher named in the session parameters (`nexus`, or `node dist/cli/index.js` inside the NEXUS repo). Add `--audit-log` with a file inside the evidence folder. Report each line as ok, warning or failed. Do not retry a failed check with other flags.
4. Print the gates from the session rules as a short list, with who approves each one.
5. List the commands only a human may run in this session: `fleet approve|start|advance|finish|block|unblock|init`, `baseline init|record`, `memory init|signoff|expire|link-proposal`, `learn`, `apply`, and any command line that has `--write`, `--yes`, `--accept-dep`, `--accept-baseline-failure` or `--restart`. You may propose the text of such a command. You must not run it.
6. Stop. Say what you need from me before the next stage.

Reply format: what I ran (command, exit code), what I found, what I could not verify, what I need from you. Never quote source lines or secret values.
