---
description: Compare two replay result files and show the differences as a table by scenario id. Never opens response bodies.
argument-hint: <old-results> <new-results>
---

Compare two result files or folders (read-only).

Arguments: $ARGUMENTS (the old result first, the new result second).

1. Run `nexus compare OLD NEW --audit-log EVIDENCE_DIR/nexus-audit.jsonl` with the launcher named in the session parameters. Save the output in the evidence folder.
2. If the command exits 2, report the message and stop. Exit 1 means differences were found: that is a result.
3. Show a table by scenario id: scenario, verdict (same, different, missing), what differs (status code, header names, body size class), and whether the comparison is complete. A comparison with missing scenarios is incomplete. Say so and name the missing ones.
4. Never open, print or quote a response body or a header value. Report names and sizes only.
5. Do not decide that a difference is acceptable. Accepting differences is a human decision at a gate. If I want to record it, give me the command text for me to type in a terminal.

Reply format: what I ran (command, exit code), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
