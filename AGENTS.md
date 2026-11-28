# AGENTS.md: read this first

You are building and operating **NEXUS**, an in-house, governed engine that helps migrate Node.js banking microservices
(JavaScript and TypeScript) from any Node.js major from 14 through 23 to Node.js 24 safely. This repository already contains a working, tested base.
Your job is to continue it task by task, without breaking what works and without claiming anything you did not run.

## Read in this order
1. `docs/SPEC.md`: what NEXUS is, what exists, the exact CLI contract.
2. `docs/TASKS.md`: the ordered work. Do the first task not marked DONE. One task at a time.
3. `docs/DECISIONS.md`: decisions already made. Do not reopen them without a written reason.
4. `docs/OPEN-ITEMS.md`: things nobody has confirmed. Never treat these as facts.
5. `docs/PLAYBOOK.md`: only when you are asked to run a migration on a real service repository.
6. `docs/ENTERPRISE-IMPROVEMENTS.md`: the longer roadmap. Work from it only after the tasks in `docs/TASKS.md` are DONE, in the wave order it gives.
7. `docs/OPERATOR-GUIDE.md` and `docs/VDI-GUIDE.md`: how people run NEXUS, including in a company VDI. Keep them true when behaviour changes.
8. `.cursor/rules/`: coding, testing and safety rules. They always apply.

## The one rule that matters most
**A task is done only when `npm run verify` prints `VERIFY PASSED` and you have pasted its last 15 lines into your reply.**
If it fails, fix the cause. Do not weaken, skip, delete or rewrite a test to make it pass. If a test is genuinely wrong,
say so, explain why, and change it in a separate, clearly described step.

## Commands (run from the repository root)
| Purpose | Command |
|---|---|
| Install exactly what the lockfile says | `npm ci` |
| Build | `npm run build` |
| Type-check source and tests | `npm run typecheck` |
| Unit tests | `npm test` |
| Everything, including CLI smoke tests, packaging and portable bundle | `npm run verify` |
| Build the portable bundle for VDIs | `npm run bundle` (after `npm run build`) |
| Check a machine | `node dist/cli/index.js doctor` |
| Run the CLI from source | `npm run dev -- <command>` |
| Run the built CLI | `node dist/cli/index.js <command>` |

Requires Node.js 22.12 or newer. NEXUS runs on its own toolchain. It is **not** run on the migrated service's Node 18 runtime.

## Hard rules (a violation is a defect, however good the feature)
1. Never read, print, log, commit or transmit secrets, tokens, private keys, `.env` files or customer data. Reports contain file and line numbers, never code snippets.
2. NEXUS never writes to a repository unless asked with `--write`, and then only if the git working tree is clean. It never pushes, merges or deploys.
3. Never change business logic. Recipes must not touch amount calculation, rounding, authorization, transaction ordering or idempotency. Anything that could is `bankingSensitive: true` and needs human approval before it is used.
4. A transformation is allowed only if it is binding-aware (resolves what an identifier really refers to), idempotent, and has tests for: it changes what it should, it leaves lookalikes alone, a second run changes nothing, and formatting outside the target is untouched.
5. If you cannot confirm a Node.js behaviour from an official page (nodejs.org, the Node.js changelog, npm docs), do **not** write it as a fact. Make the rule detect-only, set `evidence` to `second-hand`, and add it to `docs/OPEN-ITEMS.md`.
6. Do not add network calls, telemetry or external services. The only allowed network use is `npm ci` against the configured registry.
7. Do not add dependencies casually. Each new dependency needs a one-line reason in `docs/DECISIONS.md`, a pinned major version, and must be in `dependencies` if used at runtime (not `devDependencies`).
8. Never report a stage as passed if it did not run. Say "not run" and why.

## How to work a task
1. Read the task in `docs/TASKS.md` fully, including its acceptance checks.
2. Write the failing tests first.
3. Implement the smallest change that passes them.
4. Run `npm run verify`. Fix until it prints `VERIFY PASSED`.
5. Update `docs/TASKS.md` (mark DONE with the date), `docs/SPEC.md` if the CLI changed, and `docs/VERIFICATION.md` with what you actually ran.
6. Commit with a message of the form `T07: add fs.constants recipe`. One task per commit. Do not push.

## When to stop and ask a human
- A task needs a decision that is not in `docs/DECISIONS.md`.
- Licensing (Moderne), data-handling or security approval is involved.
- You would need to touch real service code, real credentials or a production host.
- Two sources disagree about a Node.js fact.
