# Claude Code facts used by this kit: source and status

DRAFT. Every Claude Code configuration fact the kit relies on is listed here with the page it came from.
The pages were read on 2026-11-28 from `code.claude.com` (the official Claude Code documentation, which
`docs.claude.com` and `docs.anthropic.com` redirect to). Claude Code changes quickly: the pages cite
minimum versions for several keys, so **record the exact Claude Code version the bank installs** and
re-check this table against that version's docs before rollout.

Status values:

- **CONFIRMED**: stated directly on the cited page.
- **PARTIAL**: the page supports part of it; the rest is inference, marked in the note.
- **UNCONFIRMED**: not found in the pages read. Do not rely on it. Test it on the VDI image first.

Page short names used below (all under `https://code.claude.com/docs/en/`):

| Short | URL |
| --- | --- |
| memory | https://code.claude.com/docs/en/memory |
| settings | https://code.claude.com/docs/en/settings |
| settings-reference | https://code.claude.com/docs/en/settings-reference |
| permissions | https://code.claude.com/docs/en/permissions |
| hooks | https://code.claude.com/docs/en/hooks |
| managed-settings | https://code.claude.com/docs/en/managed-settings |
| skills | https://code.claude.com/docs/en/skills |
| sub-agents | https://code.claude.com/docs/en/sub-agents |
| headless | https://code.claude.com/docs/en/headless |
| cli-reference | https://code.claude.com/docs/en/cli-reference |
| vs-code | https://code.claude.com/docs/en/vs-code |
| sandboxing | https://code.claude.com/docs/en/sandboxing |
| setup | https://code.claude.com/docs/en/setup |
| network-config | https://code.claude.com/docs/en/network-config |
| data-usage | https://code.claude.com/docs/en/data-usage |
| zero-data-retention | https://code.claude.com/docs/en/zero-data-retention (listed in the docs index; **not read in full**) |
| monitoring-usage | https://code.claude.com/docs/en/monitoring-usage (listed in the docs index; **not read**) |

## A. Memory files (CLAUDE.md)

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| A1 | Memory files load from: managed policy location, `~/.claude/CLAUDE.md` (user), `./CLAUDE.md` or `./.claude/CLAUDE.md` (project), and `./CLAUDE.local.md` (personal, project-specific, meant to be gitignored). | memory | CONFIRMED | `CLAUDE.md`, `CLAUDE.service.md` placement |
| A2 | CLAUDE.md content is context, not enforcement. Hard guarantees come from permission rules and hooks. | memory, permissions | CONFIRMED (stated in both; wording differs) | whole kit |
| A3 | `@path/to/file` imports are expanded at launch, relative to the file that contains them, to a maximum depth of four hops. Imports do not reduce context cost. Imports of files outside the working tree trigger an approval dialog the first time. | memory | CONFIRMED | `CLAUDE.md` (`@AGENTS.md`) |
| A4 | Aim for under about 200 lines per memory file. Contradicting instructions in different files may be resolved arbitrarily. | memory | CONFIRMED | `CLAUDE.md` restates, never contradicts |
| A5 | Claude Code reads `AGENTS.md` only when no `CLAUDE.md` / `CLAUDE.local.md` exists. If a `CLAUDE.md` exists, put `@AGENTS.md` in it to load it. (Page gives a minimum version for the built-in AGENTS.md loader: check it against the installed version.) | memory | CONFIRMED | `CLAUDE.md` first line |
| A6 | `.cursor/rules/*.mdc` is not a Claude Code memory source. `/init` can fold Cursor rules into a new CLAUDE.md once. | memory | PARTIAL: the page lists Cursor rules only as a one-time `/init` migration input and lists no runtime loading. "Never loaded at runtime" is an inference. Verify with `/context` in a real session. | `CLAUDE.md` restates `30-security-and-banking.mdc` |
| A7 | `.claude/rules/*.md` files exist. Optional `paths` frontmatter scopes them to matching files. Only `paths` is read from the frontmatter. | memory | CONFIRMED | not used (Cursor `alwaysApply` / `description` keys would be ignored) |
| A8 | Block-level HTML comments in CLAUDE.md are stripped before injection. | memory | CONFIRMED | maintainer notes in CLAUDE files |
| A9 | `/context` shows what is loaded; `/memory` lists loaded memory files. | memory | CONFIRMED (`/context`), PARTIAL (`/memory` listing wording) | README verification step |
| A10 | Auto memory is on by default. `autoMemoryEnabled: false` in settings turns it off per project; `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` also exists. Memory files are excluded from the transcript cleanup sweep. | memory | CONFIRMED | `settings.example.json` |
| A11 | Managed `claudeMd` setting lets an admin push instructions. | managed-settings | PARTIAL: key name seen in the managed-settings page; exact value shape not exercised. Not used in the examples. | MANAGED-SETTINGS-NOTE |

## B. Settings files and permission rules

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| B1 | Settings scopes and files: managed; user `~/.claude/settings.json`; project `.claude/settings.json` (committed); local `.claude/settings.local.json` (personal, gitignored). Higher scopes win; array settings such as `permissions.allow` are merged across scopes. | settings | CONFIRMED | `settings*.example.json` |
| B2 | Settings files are strict JSON (no comments). `"$schema": "https://json.schemastore.org/claude-code-settings.json"` gives validation in VS Code. | settings, vs-code | CONFIRMED | `SETTINGS-EXPLAINED.md` carries the comments |
| B3 | Rule syntax is `Tool` or `Tool(specifier)`. Evaluation order: deny, then ask, then allow; first match wins; an allow rule cannot carve an exception out of a deny rule. | permissions | CONFIRMED | all settings files |
| B4 | Bash rules are glob patterns where `*` can appear anywhere; a trailing ` *` also matches the bare command (`Bash(git push *)` matches `git push`). | permissions | CONFIRMED | all settings files |
| B5 | Compound commands (`&&`, `;`, `\|`) are checked per subcommand. Some wrappers (`timeout`, `time`, `nice`, `nohup`, `stdbuf`) are stripped before matching. `npx`, `docker exec` and similar are not stripped. | permissions | CONFIRMED | deny list includes `npx *` |
| B6 | Bash deny/allow patterns are **not a security boundary**: variations such as `git -C . push`, absolute paths, `sh -c '...'`, or a script that runs the command are not caught by a narrow pattern. | permissions | CONFIRMED | why the kit adds a hook and a human gate |
| B7 | `Read(...)` / `Edit(...)` rules use gitignore-style patterns. `//path` is absolute, `~/` is home, `/path` is relative to the settings file's project, `./` or bare is relative to the current directory. `**` matches across directories. | permissions | CONFIRMED | deny list |
| B8 | A `Read` deny rule is applied to Claude's built-in file tools and to file commands Claude Code recognises (for example `cat`), and also blocks `Edit`/`Write` on the same path. It does **not** stop an arbitrary program (`node script.js`, `grep -r`, a test run) from reading the file. | permissions | CONFIRMED | why `Bash(node *)` must not be allowed broadly |
| B9 | `.claudeignore` has no effect on Claude Code (use deny rules). | permissions | PARTIAL: stated as "not a supported mechanism" in my reading; re-check wording | not used |
| B10 | `permissions.defaultMode` accepts `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. `permissions.disableBypassPermissionsMode: "disable"` blocks bypass mode and is a lock that stricter scopes keep. | permissions, settings-reference, managed-settings | CONFIRMED | `settings.example.json` |
| B11 | Allow rules from project settings take effect only after the workspace is trusted. Deny and ask rules apply immediately. Auto-mode and bypass-mode defaults cannot be set from project settings. | permissions, settings | PARTIAL: trust rule confirmed for hooks/env/allow; "deny applies before trust" is my reading, **verify** | README |
| B12 | `permissions.blockReadsOutsideWorkingDirectories` makes the file tools refuse reads outside working directories. `permissions.blockWritesOutsideWorkingDirectories` (v2.1.314+) does the same for `Write`/`Edit`/`NotebookEdit`. Neither limits shell commands or hooks. | permissions | CONFIRMED | `settings.example.json` |
| B13 | Directories outside the project are added as working directories with `--add-dir` (CLI), `/add-dir`, or `permissions.additionalDirectories`. A directory listed only in repository settings does not satisfy the "outside" block; user or managed scope does. | cli-reference, permissions | PARTIAL: `--add-dir` confirmed; the "repository settings do not count" nuance is from the permissions page text and should be **verified** by test | `prompts/00-session-start.md` |
| B14 | `WebFetch` and `WebSearch` are separate tools. A bare tool name in `deny` removes the tool. `mcp__*` style rules can deny MCP tools. | permissions | CONFIRMED | deny list |
| B15 | The `PowerShell` tool exists with its own `PowerShell(...)` rules. On native Windows, Claude Code uses Git Bash for the Bash tool if Git for Windows is installed; otherwise the shell tool is PowerShell. **Bash rules do not apply to PowerShell commands.** | permissions, setup | CONFIRMED | mirrored `PowerShell(...)` rules; OPEN-QUESTIONS |
| B16 | Path patterns containing Windows backslashes in `Bash(...)`/`PowerShell(...)` rules. | permissions | UNCONFIRMED | placeholders in the service example are POSIX-style; test on the VDI |
| B18 | `/permissions` opens a dialog listing every permission rule and the settings file each rule comes from. The permissions page also states that permission rules are enforced by Claude Code, not by the model, and that prompt or CLAUDE.md instructions do not change them. | permissions | CONFIRMED | test steps, `CLAUDE.md` |
| B17 | Sandboxing is available on macOS, Linux, and WSL2. Native Windows has no sandbox. | sandboxing | CONFIRMED | README, OPEN-QUESTIONS |

## C. Hooks

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| C1 | Hooks are configured under `hooks` in a settings file as event name, then matcher, then a list of handlers. Command handlers use `"type": "command"` with `command` and optional `args`. `${CLAUDE_PROJECT_DIR}` is available in the command and args. | hooks | CONFIRMED | `hooks/hooks.fragment.json` |
| C2 | Command hooks receive one JSON object on stdin: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `tool_name`, `tool_input`, `tool_use_id`. For Bash the command is `tool_input.command`. | hooks | CONFIRMED | `hooks/guard-bash.mjs`, `hooks/audit-log.mjs` |
| C3 | `PreToolUse` hook: exit code 2 blocks the tool call and stderr is shown to Claude as the reason. Other non-zero exit codes do not block. | hooks | CONFIRMED | `hooks/guard-bash.mjs` |
| C4 | A blocking hook result takes precedence over allow rules; a hook cannot override a deny rule in the other direction (deny still wins). | permissions, hooks | CONFIRMED | SETTINGS-EXPLAINED |
| C5 | `PostToolUse` input adds `tool_response` and `duration_ms`. Failed calls go to `PostToolUseFailure` (and `tool_response` is the error text). | hooks | CONFIRMED | `hooks/audit-log.mjs` |
| C6 | A numeric Bash **exit code** field in `PostToolUse` input. | hooks | UNCONFIRMED: Bash `tool_response` is documented as `stdout`, `stderr`, `interrupted`, `isImage`. The audit hook therefore logs "success" or "failure" by event name and does **not** claim an exit code. | `hooks/audit-log.mjs` |
| C7 | `allowManagedHooksOnly` in managed settings restricts which hooks run; `disableAllHooks` does not disable managed hooks. | hooks, managed-settings | CONFIRMED (first), PARTIAL (second: stated for managed hooks in my reading) | MANAGED-SETTINGS-NOTE |
| C8 | Hook processes inherit the parent environment, so an env var such as `NEXUS_EVIDENCE_DIR` exported before launching `claude` is visible to hooks. | hooks | CONFIRMED | `hooks/audit-log.mjs` |
| C9 | Project hooks in settings files are subject to workspace trust in interactive mode. In `-p` (print) mode the trust dialog is skipped. | hooks, headless | PARTIAL: trust-dialog skip in `-p` is documented on the headless page; effect on hooks should be **verified** | README warning about repos that already contain `.claude/` |

## D. Slash commands, subagents, skills

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| D1 | Custom slash commands are Markdown files in `.claude/commands/` (project) or `~/.claude/commands/` (user); they are folded into skills and keep working. The file name is the command name. Frontmatter keys seen: `description`, `argument-hint`, `disable-model-invocation`, `allowed-tools`. `$ARGUMENTS` is replaced by the typed arguments. | skills | CONFIRMED | `prompts/README.md` |
| D2 | Subagents are Markdown files with YAML frontmatter in `.claude/agents/` (project) or `~/.claude/agents/` (user). Frontmatter seen: `name`, `description`, `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `hooks`. Unknown fields are ignored silently. | sub-agents | CONFIRMED | `agents/nexus-diff-reviewer.md` |
| D3 | Subagent `tools` allowlist of `Read, Grep, Glob, Bash` gives a read-only reviewer; Bash is still governed by the session's permission rules. | sub-agents, permissions | PARTIAL: inherited-permission behaviour is stated generally; verify the reviewer cannot run write commands | `agents/nexus-diff-reviewer.md` |

## E. Headless mode, CLI, VS Code

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| E1 | `claude -p "prompt"` runs non-interactively and exits. `--output-format text\|json\|stream-json` is supported. Exit code is 0 on success, non-zero on failure. | headless, cli-reference | CONFIRMED | README (optional automation) |
| E2 | `--bare` skips hooks, skills, plugins, MCP, auto memory, and CLAUDE.md discovery. Do **not** use it for migration work. | headless, cli-reference | CONFIRMED | README |
| E3 | Flags used in the kit: `--add-dir`, `--permission-mode`, `--allowedTools`, `--disallowedTools`, `--max-turns`, `--settings`, `--setting-sources`, `--append-system-prompt-file`. | cli-reference | CONFIRMED (flag existence); exact semantics of `--setting-sources` for managed scope **verify** | README |
| E4 | VS Code extension requires VS Code 1.94 or later, bundles its own Claude Code binary for the panel, shares `~/.claude/settings.json` with the CLI, supports `@file` mentions, and prompts "Trust this folder in Claude Code?". To use `claude` in the integrated terminal you need the CLI installed separately. | vs-code | CONFIRMED (first four), PARTIAL (separate CLI wording) | README |
| E5 | VS Code extension settings seen with full IDs: `claudeCode.initialPermissionMode`, `claudeCode.claudeProcessWrapper`, `claudeCode.environmentVariables`. `useTerminal` is listed in a table; the `claudeCode.` prefix is presumed. `initialPermissionMode` is read from user settings only. | vs-code | CONFIRMED / PARTIAL as stated | OPEN-QUESTIONS |
| E6 | Managed settings are read by the VS Code extension as well as the CLI. | vs-code, managed-settings | PARTIAL: both pages describe managed settings applying to Claude Code surfaces; extension-specific statement not found | MANAGED-SETTINGS-NOTE |

## F. Managed (enterprise) settings

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| F1 | File-based managed settings paths: macOS `/Library/Application Support/ClaudeCode/managed-settings.json`; Linux and WSL `/etc/claude-code/managed-settings.json`; Windows `C:\Program Files\ClaudeCode\managed-settings.json`. MDM/registry and server-managed delivery also exist. | managed-settings, settings | CONFIRMED | MANAGED-SETTINGS-NOTE |
| F2 | Managed settings cannot be overridden by user or project settings. `allowManagedPermissionRulesOnly` makes managed rules the only source of permission rules (and drops `additionalDirectories` from other sources). | managed-settings, settings | CONFIRMED | `managed-settings.example.json` |
| F3 | `permissions.disableBypassPermissionsMode`, `allowManagedHooksOnly`, `allowManagedPermissionRulesOnly` are documented managed keys. | managed-settings, settings-reference | CONFIRMED | `managed-settings.example.json` |
| F4 | `forceLoginMethod`, `forceLoginOrgUUID`, `env`, `cleanupPeriodDays`, `autoMemoryEnabled` exist as settings keys. | settings-reference | CONFIRMED (existence); allowed values for `forceLoginMethod` **verify** | `managed-settings.example.json` |
| F5 | `DISABLE_UPDATES` env var blocks all update paths including `claude update`; `DISABLE_AUTOUPDATER` only stops the background check. | setup | CONFIRMED | `managed-settings.example.json` |
| F6 | Admin sources are not "one wins" for every key: some keys are locks (strictest wins), arrays merge, others take the highest-ranked source. | settings | CONFIRMED | SETTINGS-EXPLAINED |

## G. Data handling, telemetry, networks

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| G1 | Prompts and model outputs, which include file contents the agent reads, are sent over TLS 1.2+ to the model provider. Claude Code needs network access to the provider; there is **no fully offline mode**. | data-usage, network-config | CONFIRMED | OPEN-QUESTIONS, what-may-leave-the-VDI |
| G2 | Commercial terms (Team, Enterprise, API, third-party platforms): Anthropic does not train generative models on code or prompts sent to Claude Code unless the customer opts in (for example the Development Partner Program). Consumer plans differ. | data-usage | CONFIRMED | OPEN-QUESTIONS (which account type will the bank use?) |
| G3 | Standard retention for commercial users is 30 days; zero data retention (ZDR) is per-organisation, for qualified accounts on Claude for Enterprise. | data-usage | CONFIRMED | OPEN-QUESTIONS |
| G4 | Session transcripts are stored locally in plaintext under `~/.claude/projects/` for 30 days by default; `cleanupPeriodDays` changes that. | data-usage | CONFIRMED | `settings.example.json`, what-may-leave-the-VDI |
| G5 | `/feedback`, `/bug`, `/share` send conversation history including code to Anthropic (retained 5 years for feedback transcripts). Session-quality survey follow-up can upload transcripts if the user answers Yes. | data-usage | CONFIRMED | README guidance, `managed-settings.example.json` |
| G6 | `DISABLE_TELEMETRY=1` stops usage metrics; `DISABLE_ERROR_REPORTING=1` stops error reports; `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1` stops surveys; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` disables all non-essential traffic at once. | data-usage | CONFIRMED (metrics, survey, non-essential); `DISABLE_ERROR_REPORTING` confirmed by name on the page, not exercised | `managed-settings.example.json` |
| G7 | On Amazon Bedrock, Google Cloud Agent Platform, or Microsoft Foundry, error reporting/telemetry/bug reporting are off by default. | data-usage | CONFIRMED | OPEN-QUESTIONS |
| G8 | Proxy and TLS inspection: standard `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` variables, a custom CA via `NODE_EXTRA_CA_CERTS`, and mTLS variables are supported. Specific variable names and the list of required URLs are on the network-config page. | network-config | PARTIAL: confirmed in the earlier read; exact variable list **re-read the page** when writing the bank's network request | OPEN-QUESTIONS |
| G9 | OpenTelemetry usage monitoring exists (`monitoring-usage` page). | docs index | UNCONFIRMED (page not read): do not assume what it records | OPEN-QUESTIONS |
| G10 | Gateway/LLM-proxy base-URL configuration (for routing through a bank gateway). | network-config / model-config | UNCONFIRMED (not read in this pass) | OPEN-QUESTIONS |

## I. Git behaviour of Claude Code

| # | Fact | Source | Status | Used in |
| --- | --- | --- | --- | --- |
| I1 | By default commits made by Claude Code get a git trailer such as `Co-Authored-By`; PR descriptions get plain text. The `attribution` setting (any file) customises or hides it (`false` hides all); `includeCoAuthoredBy` is deprecated. | settings-reference | CONFIRMED | OPEN-QUESTIONS Q10, reviewer check C10. **Not changed by the kit's settings.** |
| I2 | `includeGitInstructions` turns off Claude Code's built-in commit/PR guidance when a CLAUDE.md sets its own commit rules. | settings-reference | CONFIRMED (key exists; exact default and effect not exercised) | OPEN-QUESTIONS Q10 |

## H. Things deliberately NOT claimed

- No claim that Claude Code can run with no network at all.
- No claim about how Windows paths are matched in permission rules (B16).
- No claim that a Bash exit code is available to hooks (C6).
- No claim that `.cursor/rules/*.mdc` are ignored in every Claude Code version (A6 is an inference).
- No setting key outside this table appears in any JSON file in this kit. If a key is not listed in B, C, F or G
  above, it is not in the kit. Where an example needs an admin-specific value it is a clearly marked
  placeholder such as `REPLACE-WITH-BANK-ORG-UUID`.
