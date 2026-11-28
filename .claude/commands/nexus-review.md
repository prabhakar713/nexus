---
description: Run the read-only diff reviewer subagent over the working-tree diff or a commit range.
argument-hint: [commit-range]
---

Review the changes with the read-only reviewer. Nothing is edited.

Range to review (blank means the uncommitted working-tree diff plus the commits on this branch): $ARGUMENTS

1. Hand the range above to the `nexus-diff-reviewer` subagent. It may only read, search and run read-only git commands. If the subagent is not listed under `/agents`, say so and stop; do not review the diff yourself in its place.
2. Give the subagent the session parameters (service, branch, evidence folder) but none of your own conclusions: the review must not inherit them.
3. Print the report it returns without editing it: the verdict (PASS, PASS WITH NOTES, FAIL), each check as PASS, FAIL or UNKNOWN, and the hunks a human must read first. Evidence is commit id plus `file:line`, never source text.
4. Saving the review file is mine to do. Offer the file name and wait. Do not write it into the repository.
5. A reviewer can miss what the author missed. Remind me that I still read the diff.

Reply format: what I ran, what the reviewer found, what I changed ("nothing changed"), what could not be verified, what I need from you.
