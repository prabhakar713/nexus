---
description: Run the leap check against the catalog, group the result by verdict, and flag the safe lockfile procedure without running it.
argument-hint: <service-dir> [catalog-file]
---

Leap check (read-only).

Arguments: $ARGUMENTS (the service folder, then optionally the catalog file; the session parameters name the default catalog).

1. Run `nexus leap check SERVICE_DIR --catalog CATALOG --audit-log EVIDENCE_DIR/nexus-audit.jsonl` with the launcher named in the session parameters. Save the output in the evidence folder.
2. If the command exits 2, report the message and stop. Exit 1 means at least one dependency has a blocking verdict: that is a result.
3. Group the dependencies by verdict. For each group list name, current version, target version, and the reason NEXUS prints. Do not decide that a version is safe from memory. Anything NEXUS does not state is "confirm".
4. If any dependency needs a lockfile change, describe the safe lockfile procedure from the project documentation in words. Do not run it. Changing a lockfile, adding or updating a package is a human step with its own approval.
5. Say which verdicts block the next gate and who approves them.

Reply format: what I ran (command, exit code, evidence file), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
