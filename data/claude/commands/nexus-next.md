---
description: Show the fleet status and the next proposed service, explain it, and remind that starting it is human-only.
argument-hint: [fleet-dir]
---

Fleet status and the next proposal (read-only).

Fleet folder (blank means the one named in the session parameters): $ARGUMENTS

1. Run `nexus fleet status --fleet FLEET_DIR --format text`, then `nexus fleet next --fleet FLEET_DIR --format text`, where FLEET_DIR is the folder above and `nexus` is the launcher named in the session parameters.
2. Report the state of every service in one table: service, state, blocked or not, what it waits for.
3. Explain the proposal from `fleet next` in plain words: which service, why that one, and which rule or gate decided it.
4. Remind me that starting a service is human-only. If I want to start it, give me the command text for me to type in a terminal. Do not run `fleet start`, `fleet approve`, `fleet advance`, `fleet finish`, `fleet block`, `fleet unblock` or `fleet init`.
5. If a command exits 2, report the message and stop.

Reply format: what I ran (command, exit code), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
