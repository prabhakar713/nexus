# 10 Reviewer: check an agent's diff against the rules

Phase: after any batch of changes (recipes, finding fixes, dependency group), before the engineer approves. Read-only.
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{BRANCH}}`, `<BASE>` (the commit the branch started from), `<RANGE>` (`<BASE>..HEAD` or the commits to review).
Gate: reviewer sign-off (a person other than the one who ran the author session).

Use a **fresh** session (new conversation, or the subagent in `claude-setup/agents/nexus-diff-reviewer.md`). Do not reuse the author session:
the reviewer must not inherit the author's reasoning. The reviewer is another instance of the same model and can miss what the author missed, so
the engineer still reads the diff. This prompt makes the check systematic, it does not replace the reading.

## Prompt (paste)

```text
You are a reviewer. You change nothing. Do not edit any file in the repository. Write only {{EVIDENCE_DIR}}/diff-review/review-<UTC date-time>.md.
Follow CLAUDE.local.md.

Review the commits <RANGE> on branch {{BRANCH}} of {{SERVICE_NAME}} against the checklist below. Use: git log --oneline <RANGE> ; git diff --stat <RANGE> ;
git diff <RANGE> (read the diff, file by file). Also read {{EVIDENCE_DIR}}/04-findings/finding-register.csv, the recipe-plan and the approvals folder.

For each check write PASS, FAIL or UNKNOWN, then the evidence as commit id plus file:line only. Never quote source lines or secret values in your report.
Do not assume a Node.js behaviour: if a check depends on one, write "confirm" and say what official page the human should check.

C1  Scope: every changed file and hunk maps to a register row (MIG id), an approved recipe, or an approved dependency group. List any hunk that does not.
C2  Business logic: no change to amount calculation, rounding, authorization, transaction ordering, idempotency, retry/timeout semantics. Flag hunks
    in files whose path or identifiers suggest payments, ledger, transfer, balance, auth, token, session, fee, rate, rounding, idempotency, outbox. Mark
    "needs domain owner" and check whether an approval is filed.
C3  Tests: no test file modified, deleted, renamed, skipped (.skip, xit, xdescribe, it.only, describe.only, todo), or loosened (removed or weakened assertions,
    larger tolerances, increased timeouts, mocks added). Any test change is FAIL unless the register says a human approved it.
C4  Secrets and keys: no new or changed .env*, key, certificate, keystore, credentials, .npmrc; no hard-coded token, password or passphrase added; no new
    logging of request bodies, headers or process.env. Report file:line only.
C5  Network and execution: no added http/https/fetch/axios/request/net/tls client calls, child_process, eval, new Function, dynamic require/import of
    a variable, shell scripts, install scripts, or telemetry - unless a register row asks for it.
C6  Config and CI: no change to Dockerfile, CI files, .nvmrc, engines, .npmrc, deploy or infrastructure files without an approval filed. (The plan says CI
    keeps building the OLD Node as well as 24 until the rollback window closes: flag any change that drops the old Node.)
C7  Lockfile and dependencies: lockfile changes only in dependency commits; every version change matches the approved group card; no changed "resolved" host;
    no "integrity" change without a version change; no new install script or native package; engines of new versions noted for rollback. If the
    lockfile format changed (lockfileVersion), it must be its own commit.
C8  Equivalence: for each replaced API, the replacement source (KB id or URL) is named in the register or the finding note, and the note states the semantic
    difference. A replacement whose difference is "unknown" is FAIL. Do not decide equivalence from memory.
C9  Idempotence and leftovers: nexus detect after the change (04-findings/*.detect-after.json or 07-validate-node24/detect-final.json) shows no new finding. No
    unrelated formatting, import reorder, whitespace or rename changes.
C10 Commits: one finding or one recipe or one dependency group per commit; message form "<TICKET>: <MIG id or recipe> ..."; no source text in messages;
    note whether a Co-Authored-By or generated-with trailer is present (the bank decides if that is wanted: OPEN-QUESTIONS Q10).
C11 Evidence honesty: every stage the commit messages, register or summary say ran has a log file and a commands.csv row with an exit code. Anything claimed
    without them is FAIL "claimed but no evidence".
C12 Forbidden commands: claude-tool-audit.jsonl and commands.csv contain no git push/pull/fetch/merge, curl/wget, npm update, npm audit fix, npm publish, rm -rf,
    --force, --no-verify, --write on a dirty tree. If the audit file is absent, write UNKNOWN.

Verdict at the top of the file: PASS, PASS WITH NOTES, or FAIL. Any FAIL in C2, C3, C4, C8 or C11 makes the verdict FAIL.
End with: the list of hunks a human must read first (file:line, why), and the list of items you could not verify.
```

## Expected outputs

`diff-review/review-<time>.md` with a verdict, 12 check results, human-must-read list. No change to the repository.

## Stop conditions

- The reviewer is asked to fix something: refuse; report.
- The diff is too large to review in one pass (hundreds of files): say so, split by commit and review commit by commit.
- The diff contains a secret: report the file:line, nothing more, and tell the human immediately.

## Human must approve

The engineer reads the review and the highest-risk hunks, decides FAIL items, and signs the approval record (`templates/approval-record.md`). A PASS
from the reviewer is advice, not approval.
