# 03 Apply safe NEXUS recipes (dry run, review, then write)

Phase: PLAYBOOK Phases 8 to 10, "existing tool" lane. Gate: G3.
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{BRANCH}}`, `{{FROM_MAJOR}}`.
Preconditions: G1 approved (baseline recorded), clean tree on `{{BRANCH}}`, `04-findings/finding-register.csv` exists.

Recipes that exist in the NEXUS checkout used to prepare this kit (verify with `{{NEXUS}} recipes`, they can change):
`nexus.util-is-array`, `nexus.import-assertions-to-attributes`, `nexus.fs-access-constants`, `nexus.util-extend`,
`nexus.slowbuffer`. All listed as low risk and not banking-sensitive in that source. A recipe not on this list, or one
marked `bankingSensitive: true`, is **not** used by this prompt.

## Prompt part 1: dry run and review (no writes)

```text
Recipes for {{SERVICE_NAME}}, dry run only. No edits. Write only into {{EVIDENCE_DIR}}/03-recipes/. Follow CLAUDE.local.md.

Step 1. Run {{NEXUS}} recipes --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl and save the output to 03-recipes/recipes.json.
        For each recipe in it, note id, risk, bankingSensitive and appliesTo.
Step 2. Using 01-discovery/detect.json, list which register findings each recipe could address, by rule id, file and line.
        Do not guess: if no finding matches, say "no matching finding".
Step 3. For each recipe that has a matching finding AND is not bankingSensitive, run a DRY RUN, one recipe per command:
        {{NEXUS}} run {{SERVICE_DIR}} --recipe <id> --patch-out {{EVIDENCE_DIR}}/03-recipes/<id>.patch --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl
        Save stdout to 03-recipes/<id>.dryrun.json. Do NOT pass --write, --force, --commit or --branch.
        Record each command in commands.csv with its exit code.
Step 4. For each patch, write 03-recipes/<id>.review.md: files touched (path only), number of edits, which register
        findings it closes, which matching findings it did NOT close (and why, if NEXUS says), and your risk notes.
        Check specifically: any touched line near amount, rounding, authorization, transaction, ledger or idempotency code
        (path and line only). Say "needs domain owner" for any such file.
        Also check that the patch touches only lines that match a finding and that no unrelated formatting changed.
Step 5. Summarise in 03-recipes/recipe-plan.md: recipe, files, edits, closes which findings, recommend apply or skip, reason.

The patch files contain source code. Do not paste patch contents into your reply or into any other evidence file.
Stop after Step 5. Do not apply anything.
```

## Human review between the parts (G3)

The engineer opens each `.patch` (in the editor, not in the chat) and reads every changed line. The domain owner reviews
any file marked "needs domain owner". The engineer lists the approved recipe ids and writes them into part 2.
Patches contain source: keep them in the evidence folder, never send them out (`templates/what-may-leave-the-vdi.md`).

## Prompt part 2: write the approved recipes

```text
G3 is approved by <name> for recipes: <ids, one per line>. Tree must be clean on {{BRANCH}}; check with git status and
git branch --show-current first. If either is off, stop.

For each approved recipe id, one at a time:
1. Run {{NEXUS}} run {{SERVICE_DIR}} --recipe <id> --write --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl
   (I will approve the prompt for --write). Never use --force, --commit or --branch.
2. Run git diff --stat and compare it with 03-recipes/<id>.patch: same files and the same edit counts. If they differ, stop.
3. Run {{NEXUS}} run {{SERVICE_DIR}} --recipe <id> (dry run) again and confirm it reports zero edits (idempotence). If not, stop.
4. Stage exactly the files in the patch with git add <path> (never git add -A or .), then:
   git commit -m "<TICKET>: nexus <id>"   (no source text in the message)
5. Append rows to commands.csv. Write 03-recipes/<id>.applied.md: commit id, files, edit count, idempotence result.
Do NOT run the tests in this step. Do not edit anything by hand.
After all recipes: run {{NEXUS}} detect {{SERVICE_DIR}} --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl and save
03-recipes/detect-after-recipes.json; list findings closed and findings that remain (rule id, file, line only).
Stop and wait.
```

## Expected outputs

`03-recipes/` with `recipes.json`, one `.dryrun.json`, `.patch` and `.review.md` per recipe, `recipe-plan.md`,
then `.applied.md` per applied recipe and `detect-after-recipes.json`. One commit per recipe on `{{BRANCH}}`.

## Stop conditions

- A recipe is `bankingSensitive: true`, or the patch touches a file marked "needs domain owner" and no approval is recorded.
- The dry run reports `errors`, or the patch differs from what the review described.
- NEXUS refuses `--write` (dirty tree): do not use `--force`; tell the human.
- The second dry run is not idempotent (edits reported again).
- `git diff --stat` shows files that are not in the patch.
- A permission prompt names a command that is not in the steps.

## Human must approve

G3 per recipe id after reading the patch; domain owner where flagged. The reviewer prompt (`10-reviewer.md`) should run
over the commits before the engineer signs off.

## Notes

- NEXUS refuses to write unless the git tree is clean; that is its own guard. Do not remove or bypass it.
- The recipes do not remove findings they do not support (for example destructured `require` of `isArray` is detect-only).
  Those go to prompt 04, one at a time.
