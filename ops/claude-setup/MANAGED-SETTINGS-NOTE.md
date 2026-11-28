# Note for the company administrator: managed settings for Claude Code on the VDI (DRAFT)

Audience: the person who builds or controls the VDI image and the software distribution. Not for migration engineers.
Facts below cite `CONFIRMED-FACTS.md` (IDs like F1). Example file: `managed-settings.example.json`.

## What managed settings are for

Managed settings are a settings source that users and repositories cannot override (F2). The project settings in this kit
(`settings*.example.json`) protect one engineer who installs them correctly. Managed settings protect the whole VDI
population, including engineers who never read this kit. The bank should deploy at least the deny rules and the telemetry
switches there.

## Where the file goes (F1)

| Platform | Path |
| --- | --- |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| macOS | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Linux / WSL | `/etc/claude-code/managed-settings.json` |

Other delivery routes exist (device-management/registry policy, and server-managed settings from the Claude admin
console). Which one fits the bank's VDI tooling is OPEN-QUESTIONS Q9. The documentation pages to read before choosing:
https://code.claude.com/docs/en/managed-settings and https://code.claude.com/docs/en/server-managed-settings (the second
was listed in the docs index and **not** read in this pass).

The VS Code extension and the CLI share Claude Code's settings system (E4); whether the extension reads the managed file
on the VDI is PARTIAL (E6). **Test it:** install the extension, open `/permissions` (it lists every rule with the settings file it
comes from: CONFIRMED-FACTS B18), and check the managed rules are listed with their source.

## What `managed-settings.example.json` sets, and why

| Key | Effect | Fact |
| --- | --- | --- |
| `env` telemetry block: `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` | Turns off usage metrics, error reports, surveys and other non-essential traffic. `/feedback`, `/bug` and `/share` send conversation history including code to Anthropic (5-year retention for feedback transcripts), so the bank should decide whether to block those paths by policy as well. | G5, G6 |
| `cleanupPeriodDays` | Local transcripts are plaintext under `~/.claude/projects/` and live 30 days by default. 7 is a draft. On a non-persistent VDI, ask where the user profile lives. | G4 |
| `autoMemoryEnabled: false` | No automatic notes written to the profile. | A10 |
| `permissions.disableBypassPermissionsMode: "disable"` | Nobody can enter "skip all prompts" mode. This key is a lock: the strictest value any scope sets wins. | B10, F6 |
| `permissions.blockReadsOutsideWorkingDirectories`, `blockWritesOutsideWorkingDirectories` | The file tools stay within the project and explicitly added directories. The write key needs v2.1.314 or later: pin a version at least that new, or drop the key. | B12 |
| `permissions.deny` | The non-negotiable denials: web tools, MCP, secret and key reads, push/merge, network downloads, `npm publish`, `rm -rf`, PowerShell equivalents. Narrower than the project file on purpose: managed rules should be few and certain. | B3, B6 |
| `allowManagedHooksOnly: true` and managed `hooks` | Only hooks defined in managed settings run. Registers the guard hook from an admin-owned folder. Because hooks run commands on the VDI, **admin-controlled hooks mean no user can add an audit hook in their own settings**. If the bank wants `audit-log.mjs`, add it under the managed `hooks` as well and set `NEXUS_EVIDENCE_DIR` through the VDI session script (managed `env` cannot know the per-service folder). | C7 |

Not in the example, deliberately:

- `allowManagedPermissionRulesOnly`. It drops all allow rules from user and project scope (and `additionalDirectories`) (F2).
  Then **every** command the engineers need would have to be listed in the managed file, including the NEXUS launcher path,
  and `--add-dir` for evidence folders may be dropped (B13, **verify**). Use it only after the managed allow list is tested.
- `forceLoginMethod` / `forceLoginOrgUUID`: keys exist (F4) but the allowed values were not verified. Look them up in
  https://code.claude.com/docs/en/settings-reference when the bank has decided how engineers sign in (Q1).
- Provider, gateway, proxy and CA settings: see OPEN-QUESTIONS Q4 to Q5 and `network-config` (G8, G10).
- Sandbox settings: no sandbox on native Windows (B17).
- Any value that would route traffic to a particular Anthropic endpoint or cloud provider.

## Things to set up around the file

1. **Version pinning.** Install Claude Code through the bank's software channel and set `DISABLE_UPDATES=1` in managed
   `env` if updates must go through that channel. `DISABLE_AUTOUPDATER` alone does not block `claude update` (F5). Pinning
   matters because several keys in this kit have minimum versions (listed in CONFIRMED-FACTS).
2. **Git for Windows decision (B15).** If Git for Windows is installed, the Bash tool uses Git Bash and `Bash(...)` rules
   apply. If not, the shell tool is PowerShell. Keep the rule sets for both tools in sync. Decide once, document it.
3. **Hook folder.** Put `guard-bash.mjs` under an admin-writable, user-read-only folder. Hooks run with the user's rights,
   so a user-writable hook folder is a user-writable policy.
4. **Rollout test.** On a pilot VDI: `/permissions` shows the managed rules; the throwaway-repo test in
   `SETTINGS-EXPLAINED.md` is repeated with the managed file only (project settings removed); `claude --bare` is *not* used for migration
   (it skips CLAUDE.md and hooks, E2). The hook self-test passes under the VDI's Node.
5. **Record.** Keep the deployed managed file, Claude Code version, and test results with the change record for this rollout.

## What managed settings do NOT do

- They do not make CLAUDE.md enforceable. CLAUDE.md is context (A2); rules in settings are enforced by Claude Code, not
  by the model (permissions page).
- They do not stop a program the agent runs (a test, a script) from reading files or using the network (B8). Only the
  OS, the network, and account rights do that.
- They do not control what the model provider retains. That depends on the account type and agreements (G2, G3, G7).
