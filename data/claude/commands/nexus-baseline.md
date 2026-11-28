---
description: Check the baseline requirements of one service, explain each unmet one, and propose the human commands to fix it.
argument-hint: <service-dir>
---

Baseline check (read-only).

Service folder: $ARGUMENTS

1. Take the evidence folder from the session parameters. Run: `nexus baseline check $ARGUMENTS --evidence EVIDENCE_DIR --audit-log EVIDENCE_DIR/nexus-audit.jsonl` with the launcher named in the session parameters.
2. Exit 1 means a requirement is not met. That is a result, not a failure of the tool. Exit 2 is an error: report it and stop.
3. For each unmet requirement, write: the requirement id, what is missing, which role has to supply it, and the exact command a human would type. Put each proposed command in a code block and mark it HUMAN. Recording a baseline or a sign-off is human-only (`baseline init`, `baseline record`). Do not run it, and do not run it "just to see".
4. Never edit, move or delete anything in the evidence folder. Never write a baseline file yourself.
5. Say which stage is next once every requirement is met, and who approves it.

Reply format: what I ran (command, exit code), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
