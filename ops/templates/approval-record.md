# Approval record (DRAFT TEMPLATE)

One file per gate decision, saved as `approvals/<gate>-<what>.md` in the evidence folder. Approvals are given by people. An AI assistant's
agreement is never an approval, and a reviewer-prompt PASS is advice.

| Field | Value |
| --- | --- |
| Gate | G0 / G1 / G2 / G3 (recipe id) / G4 (group) / G5 / G6 / G7 / Certification |
| Service and ticket | |
| Date and time (UTC) | |
| Approver name and role | |
| Decision | APPROVED / APPROVED WITH CONDITIONS / REJECTED / DEFERRED |
| Conditions (if any) | |

## What was reviewed (by file name, commit id or register id; not by copying content)

| Item | Where |
| --- | --- |
| Evidence files read | |
| Commits / patches reviewed | |
| Register rows covered | MIG-___ |
| Reviewer prompt result (if used) | `diff-review/review-<time>.md`: verdict ______ |

## Confirmations by the approver (tick what is true)

- [ ] I read the diff or patch myself, not only the AI summary.
- [ ] No business logic changed, or the domain owner approved: ______ (name)
- [ ] No secrets, keys or customer data in the evidence I reviewed.
- [ ] Items marked "not run" or "confirm" are listed below and accepted, or sent back.
- [ ] I understand this approval covers only the items named above.

## Open items accepted by this approval

| Item | Reason accepted | Owner | Review date |
| --- | --- | --- | --- |
| | | | |

Signature / ticket-system reference: ______
