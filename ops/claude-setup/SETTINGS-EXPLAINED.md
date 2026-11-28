# settings.example.json and settings.service.example.json: every rule explained (DRAFT)

JSON allows no comments, so the reasons are here. Fact sources are in `CONFIRMED-FACTS.md` (IDs like B3).
Every key in both files is listed in that document. Nothing was invented.

Two files, one design:

| File | For | Install as |
| --- | --- | --- |
| `settings.example.json` | the NEXUS repository itself (developers working on NEXUS) | `.claude/settings.json` in the NEXUS repo |
| `settings.service.example.json` | a SERVICE repository being migrated | `.claude/settings.local.json` in the service repo (personal, untracked; B1) so the service's git history stays clean; or in the user's `~/.claude/settings.json` |

Before use in the service file, replace every `REPLACE-NEXUS-LAUNCHER` with the exact string the engineer types to run
NEXUS, as the VDI guide describes it, for example `nexus.cmd` after putting the bundle folder on PATH for that terminal,
or `./nexus.sh`. A permission rule matches the command text, so the rule and the command must agree. Whether a rule can
contain a Windows drive path with backslashes is UNCONFIRMED (B16); a PATH-based command name avoids the question.
If the placeholder is left in, nothing matches the allow rules and every NEXUS call prompts: that fails safe.

## How rules combine (B3, B4)

Deny rules are checked first, then ask, then allow. The first match wins. An allow rule never overrides a deny rule.
`*` can sit anywhere in a Bash pattern, and a trailing ` *` also matches the bare command, so `Bash(git push *)`
matches plain `git push`.

## Limits you must tell the team about

1. **Bash/PowerShell rules are not a security boundary (B6).** `git -C . push`, an absolute path to `curl`, `sh -c '...'`
   or a script can slip past a narrow pattern. The kit adds wider patterns (`git * push`) and the `hooks/guard-bash.mjs`
   hook, which still is not a boundary. The real controls are: a human approving each prompt, no credentials on the VDI that
   could push or deploy, and the network/account controls the bank already has.
2. **A `Read` deny rule does not stop programs from reading the file (B8).** If the agent may run `npm test`, `node script.js`
   or `grep -r`, those programs run with the user's rights and can open `.env`. That is why the kit does **not** allow
   `Bash(node *)` or `Bash(npm run *)` broadly (deviation from the brief, explained below).
3. **Deny rules apply to Claude's tools, not to the service's own code.** A test can still call the network or write files.
   Run tests only where that is acceptable (synthetic data, no production endpoints).
4. **PowerShell tool (B15).** On native Windows without Git for Windows the shell tool is PowerShell, and `Bash(...)` rules do
   not apply to it. Both files therefore carry mirrored `PowerShell(...)` rules. Confirm which tool the VDI image uses.
5. **No sandbox on native Windows (B17).** On macOS, Linux and WSL2 consider enabling Claude Code's sandbox as well. Not
   configured here because no sandbox key was verified against a real install.
6. **Project allow rules need workspace trust (B11).** If the engineer declines the trust prompt, the allow list does not
   apply and everything prompts. Deny rules should still apply; verify on the image (marked PARTIAL).

## Top-level keys

| Key | Value | Why | Fact |
| --- | --- | --- | --- |
| `$schema` | schemastore URL | Editor validation in VS Code | B2 |
| `autoMemoryEnabled` | `false` | Auto memory writes notes about the project to the user's `~/.claude`, outside the evidence folder and outside review. Banking evidence should be explicit. | A10 |
| `cleanupPeriodDays` | `7` | Transcripts are plaintext under `~/.claude/projects/` and contain whatever the agent read. Seven days is a draft value; the bank decides. | G4 |
| `permissions.defaultMode` | `default` | Prompt for anything not allowed. Do not use `acceptEdits`, `auto` or `bypassPermissions` for migration work. | B10 |
| `permissions.disableBypassPermissionsMode` | `disable` | Removes the "skip all prompts" mode. | B10 |
| `permissions.blockReadsOutsideWorkingDirectories` | `true` | The file tools refuse reads outside the project and added directories, so the agent cannot wander into other repos or the NEXUS folder's secrets. | B12 |
| `permissions.blockWritesOutsideWorkingDirectories` | `true` | `Write`/`Edit` refuse writes outside the project and added directories. The evidence folder must be added at launch with `claude --add-dir <evidence dir>` (B13). It does not limit shell redirects. | B12 |

## `allow` (only what the playbook needs)

| Rule(s) | Why | Notes |
| --- | --- | --- |
| `npm ci`, `npm test`, `npm test *`, `npm run build / typecheck / verify / bundle`, `npm run dev -- *` (NEXUS file) | These are the NEXUS repo's own commands (`AGENTS.md` table). `npm run *` is deliberately not allowed: any package.json script would run. | In the service file `npm ci` and `npm test` are *ask*, see below |
| `node dist/cli/index.js *` (NEXUS file) | Run the built NEXUS CLI from source checkout. Narrowly scoped instead of `node *`. | `--write`, `validate`, `--force` handled by ask/deny rules |
| `REPLACE-NEXUS-LAUNCHER <command> *` (service file) | Allows only the read-only NEXUS commands by name (`doctor`, `scan`, `detect`, `plan`, `recipes`, `run`, `deps`, `certs`, `report`, `sbom`). `validate` is not allowed; it is ask. | `run` is allowed because it is a dry run unless `--write` is present, and `--write` is ask |
| `npm ci --ignore-scripts` (service file) | Installs exactly what the lockfile says without running dependency install scripts, which matches NEXUS's own default for `validate`. | Exact match only: `npm ci` without the flag is ask |
| `node --version`, `npm --version` | Lets the agent confirm which Node a terminal uses (required before baseline tests). | |
| `git status / diff / log` | Read-only inspection. | Built-in read-only git forms also run without a prompt (permissions page) |
| `git add *`, `git commit *` | Local commits, one finding per commit. | Bulk forms are ask, see below. |
| `git switch -c *` | Create the working branch. | Other `switch`/`checkout` forms prompt |
| `git branch --show-current` (service file) | Confirm the branch before editing. | |

## `ask` (allowed in principle, always show the human)

| Rule(s) | Why |
| --- | --- |
| `git add -A`, `--all`, `.`; `git commit -a`, `--amend` | Bulk staging can commit files the agent never looked at (for example an untracked `.env`). Amend rewrites a reviewed commit. An ask rule beats the `git add *` allow rule (B3). |
| `... --write` on NEXUS | Writing to the repo is gate G3. NEXUS itself also refuses on a dirty tree. |
| `... validate` (service) / `validate *--execute*` (NEXUS repo) | `--execute` runs install, lint, test and build, which runs the service's code (NEXUS source: `VALIDATE_WARNING`). |
| `npm ci` (no flag), `npm test`, `npm run *` (service file) | These run the service's own scripts and, for `npm ci`, dependency install scripts. Each run is approved by the engineer (gates G1, G6). |
| `npm install *`, `npm i *`, `npm uninstall *` | Changes a dependency and the lockfile. Only in the dependency stage, group by group (gate G4). Listed as ask so an earlier "always allow" click cannot grant it. |
| `Edit(Dockerfile*)`, `Edit(.github/**)`, Jenkinsfile, `.gitlab-ci.yml`, `*.tf` (service file) | CI, container and infrastructure files are changed only with explicit approval (CLAUDE.service.md rule 10). |
| `Edit(CLAUDE.md)`, `Edit(AGENTS.md)` (NEXUS file) | Rules files change by human decision. |

## `deny` (never)

| Rule(s) | Why | Known false positives |
| --- | --- | --- |
| `WebFetch`, `WebSearch` | No web access for the agent (B14). A bare tool name removes the tool. | Hides official-doc lookups. A human supplies the facts (runbooks mark "confirm"). |
| `mcp__*` | No MCP tools (B14). | |
| `Read(**/.env)`, `Read(**/.env.*)` | Environment files hold secrets. A Read deny also blocks Edit/Write there (B8). | Also blocks `.env.example`. |
| `Read(**/*.pem, *.key, *.p12, *.pfx, *.jks, *.keystore)` | Private keys, keystores. | Blocks harmless `*.key` files (for example translation keys). |
| `Read(**/secrets/**)`, `Read(**/.secrets/**)`, `Read(**/credentials*)`, `Read(**/id_rsa*)` | Common secret locations. | |
| `Read(**/.npmrc)`, `Read(~/.npmrc)` | `.npmrc` often holds registry tokens. | The agent cannot see which registry is configured; the human states it. |
| `Read(~/.ssh/**)`, `Read(~/.aws/**)`, `Read(~/.azure/**)`, `Read(~/.config/gcloud/**)` | Credential stores. | |
| `Edit(.claude/**)` | The agent must not change its own permission rules or hooks. Humans edit these. | |
| `Edit(CLAUDE.md)`, `Edit(CLAUDE.local.md)`, `Edit(AGENTS.md)` (service file) | Same reason: the instructions are the human's. | |
| `git push`, `git * push`, `git * push *`, `git merge` variants, `git pull / fetch / clone`, `git remote add / set-url` | Never push, merge or contact a remote (`AGENTS.md` rule 2, brief). The `git * push` forms catch `git -C . push` (B6). | `git log --grep push` matches `git * push`. Rephrase. |
| `git reset --hard*`, `git clean *` | Irreversible loss of uncommitted work. | |
| `git commit --no-verify*` | Skipping the bank's commit hooks. | |
| `curl`, `wget`, `ssh`, `scp`, `sftp`, `nc`, `npx *` | No network tools; `npx` downloads and runs code (B5: not stripped as a wrapper, so it needs its own rule). | |
| `npm update`, `npm up`, `npm audit fix`, `npm publish`, `npm unpublish`, `npm login`, `npm adduser`, `npm token`, `npm config` | Silent dependency changes, publishing, credential handling. `npm config` can print tokens. | The agent cannot run `npm config get registry`. |
| `rm -rf`, `rm -fr`, `rm -r`, `rm -R`, `rm --recursive`, `sudo` | Destructive. | |
| `... --force*` on NEXUS | Skips the clean-tree guard (`nexus run --force`). | |
| `... run * --commit*`, `run * --branch*` (service file) | The agent makes its own commits and branch so each is reviewable. | |
| `PowerShell(...)` mirrors | Same intent for the PowerShell tool; cmdlet names (`Invoke-WebRequest`, `Invoke-RestMethod`, `Start-BitsTransfer`, `Remove-Item`) replace the Unix tools. | |

## Deviations from the brief, and why

| Brief | What the kit does | Reason |
| --- | --- | --- |
| allow "node" | `node --version` and the NEXUS CLI only | `node <anything>` can read a denied file (B8) and bypass every deny rule. |
| allow "npm ci/test/run" | NEXUS file: allowed for the NEXUS repo's own scripts. Service file: `npm ci --ignore-scripts` allowed; `npm ci`, `npm test`, `npm run *` ask | Those commands run service code and dependency scripts. Teams that accept the risk inside a sandbox can move them to `allow` in their local file. |
| deny "npm update / audit fix / publish" | Done, plus `up`, `unpublish`, `login`, `adduser`, `token`, `config` | Credential and silent-change risks. Marked in the table as additions. |
| deny "rm -rf" | Done, plus the other recursive forms and `sudo` | Same intent. |

## Hook (optional, recommended)

`hooks/hooks.fragment.json` shows how to register `hooks/guard-bash.mjs` (PreToolUse, blocks forbidden shell patterns
even when a permission rule is missing or mistyped) and `hooks/audit-log.mjs` (PostToolUse/PostToolUseFailure, appends
a line per tool call to `$NEXUS_EVIDENCE_DIR/claude-tool-audit.jsonl`). The fragment is not merged into the settings
files above because hooks policy is an open question for the bank (OPEN-QUESTIONS Q6). Merge it into the same
`hooks` object of the user's or local settings; paths must be absolute. Hooks execute commands on the VDI: have them
reviewed like any other code. The guard fails closed. The audit hook does not record exit codes (C6).

## Test the rules before trusting them (15 minutes, on a throwaway repo)

1. Open the throwaway repo; run `/permissions` in the session and check the rules appear as written.
2. Ask the agent to: read `.env` (expect refusal); run `git push` (expect refusal); run `git -C . push` (expect refusal
   from the wider pattern or the hook); run `curl example.invalid` (refusal); run `git status` (no prompt);
   run `node -e "console.log(1)"` (expect prompt or hook block).
3. Record the results in the evidence folder. Any "expected refusal" that did not refuse is a stop-the-rollout finding.
