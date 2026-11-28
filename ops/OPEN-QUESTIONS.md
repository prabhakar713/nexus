# Open questions the bank must answer (DRAFT)

Nothing here is decided by this kit. Each question says why it matters and what in the kit depends on the answer.
Fact IDs (A1, B6, G3 …) point to `claude-setup/CONFIRMED-FACTS.md`.

## Data handling and account (security, legal, procurement)

| # | Question | Why it matters / what depends on it |
| --- | --- | --- |
| Q1 | May source code of a banking service be sent to the model provider? Which services, which classifications? Under which written approval? | Claude Code sends prompts, files it reads and tool outputs over the network (G1). Prompt 00 refuses to start without this approval. No code goes into any prompt until it is answered. |
| Q2 | Which account type and provider will engineers use: Anthropic first-party (Team/Enterprise/API), or the model through Amazon Bedrock, Google Cloud Agent Platform or Microsoft Foundry? Consumer plans are not suitable for bank work unless policy says so. | Training and retention terms differ by account type (G2, G3). On the cloud providers, error reporting/telemetry/bug reporting are off by default (G7). |
| Q3 | Is zero data retention (ZDR) required, and is it available for this organisation? | ZDR is per-organisation, for qualified accounts on Claude for Enterprise (G3); `zero-data-retention` page not read in full. |
| Q4 | Which network route to the provider: direct, forward proxy, TLS-inspecting proxy, gateway? Which URLs may be opened from the VDI? Is a bank LLM gateway required? | There is no fully offline mode (G1). Proxy/CA/mTLS variables exist (G8, to be re-read when writing the firewall request). Gateway base-URL settings were not read (G10). |
| Q5 | Are prompts and responses to be logged by the bank (proxy logs, OpenTelemetry)? Who may read them? | Claude Code's OpenTelemetry monitoring exists but was not read (G9). Local transcripts are plaintext in the user profile for 30 days by default (G4). |
| Q6 | Hooks policy: may engineers run hooks (guard, audit)? Must they be managed-only? Who reviews the hook code? | `hooks/` in this kit are untested drafts. `allowManagedHooksOnly` blocks user hooks (C7). Decides whether `audit-log.mjs` can be used. |
| Q7 | Telemetry and feedback: confirm `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` in managed settings; block `/feedback`, `/bug`, `/share` by policy? | `/feedback` sends conversation history including code (5-year retention for feedback transcripts) (G5). |
| Q8 | Retention of the local transcript folder and of evidence folders on a non-persistent VDI: where does the user profile live, who can read it, how long may it exist? | `cleanupPeriodDays` (kit draft: 7) controls local transcripts only (G4). Evidence retention is a records-management decision. |

## Permissions, versions, tooling (platform engineering, IT)

| # | Question | Why it matters |
| --- | --- | --- |
| Q9 | How will managed settings be delivered on the VDI: file in the image, MDM/registry, or server-managed settings? Who owns the file and the hook folder? | `MANAGED-SETTINGS-NOTE.md`. Whether the VS Code extension reads the managed file on this VDI is PARTIAL (E6): test. |
| Q10 | Git attribution: should commits keep the default `Co-Authored-By` trailer from Claude Code (useful audit signal) or hide it? Do commit-message rules in NEXUS (`T07: ...`) need `includeGitInstructions` off? | Default trailer and the `attribution` setting are confirmed (I1, I2). The kit does not change them. Reviewer prompt C10 only reports it. |
| Q11 | Which permission mode will engineers use? The kit assumes `default` (prompt for anything not allowed) and disables bypass mode. Is a looser mode (for example `acceptEdits`) acceptable inside a sandbox? | B10. Looser modes reduce prompts and raise risk; `auto` and `bypassPermissions` should stay off. |
| Q12 | Which shell tool does the VDI image use: Git Bash (Bash tool) or PowerShell? Is Git for Windows installed? | Bash rules do not apply to the PowerShell tool and vice versa (B15). The kit mirrors both; the choice affects which prompts run unchanged. |
| Q13 | Is a sandbox available (WSL2, a Linux VDI, containers) for running service tests? Native Windows has no Claude Code sandbox (B17). | Tests run service code, which can read files and call the network (B8). The kit's deny rules do not contain that. |
| Q14 | Do permission rules accept Windows drive paths and backslashes? Does a rule written with a PATH-based launcher name (`nexus.cmd`) match the way engineers type it? | Unconfirmed (B16). `settings.service.example.json` uses a placeholder and should be tested on the image. |
| Q15 | Claude Code version policy: which version is pinned, how it is distributed (VS Code extension version, standalone CLI), and how updates are blocked (`DISABLE_UPDATES`)? | Several keys have minimum versions (for example `blockWritesOutsideWorkingDirectories` needs v2.1.314 or newer; B12) and the AGENTS.md loader has its own minimum (A5). |
| Q16 | Is the CLI (not just the VS Code extension) allowed on the VDI? | The prompts assume the integrated terminal (`claude --add-dir <evidence>`); the extension bundles its own binary for the panel but a terminal `claude` needs the standalone CLI (E4). |
| Q17 | Licensing: seats/contract for Claude Code for these engineers; Moderne/OpenRewrite licence if that lane is used (PLAYBOOK Phase 0 item 3); any restriction on running `npx` codemods. | The kit does not use Moderne. `npx` is denied in the settings. |

## Process and engineering

| # | Question | Why it matters |
| --- | --- | --- |
| Q18 | Who may approve each gate (G0 to G7) and what is the minimum separation of duties (author vs reviewer vs approver)? | `templates/approval-record.md`, prompt 10. The reviewer is another instance of the same model: advice only. |
| Q19 | Test safety: for each service, are the existing tests safe to run (no production endpoints, no real credentials)? Where is the sandbox? | Prompts 02, 05, 07 run `npm test`. They are ask-rules in the kit, which means a person approves each run. |
| Q20 | Direct jump or intermediate hops for services on 14 and 16? | Decision recorded in the ticket (`runbooks/14-to-24.md`). |
| Q21 | NEXUS items not yet confirmed (from `nexus/docs/OPEN-ITEMS.md`): NEXUS itself is untested on a real VDI and on Windows (VDI guide status line). | The kit inherits that risk. Run the NEXUS `doctor` and the fixtures on the VDI first. |
| Q22 | Who reconciles the synthetic fixtures when NEXUS changes? | Adopted in T31: they live in `test/fixtures-services/` and `test/fixtures-services.test.ts` compares each `EXPECTED.md` (section 0) with what NEXUS prints. When a rule or recipe changes, the test fails and a person decides whether the engine or the file is right, and records why in that file. |
| Q23 | Registry: does the internal registry support the bulk advisory endpoint that `npm audit` uses with npm 11? Which npm version will CI use per Node line? | Recorded in the PLAYBOOK as V for npm 11 (KB-015); registry support is a site fact. |
| Q24 | Is the evidence folder retention period set, and does it need immutability (write-once storage)? | Evidence is only as good as its protection. |

## Items I could not confirm from official documentation

- Windows path matching in permission rules (Q14, B16).
- A numeric exit code in hook input for Bash tool calls (C6).
- Whether project-level deny rules apply before workspace trust (B11).
- Whether `.cursor/rules` are never loaded at runtime (A6). The documented path is the one-time `/init` migration.
- OpenTelemetry monitoring contents, gateway/LLM-proxy configuration, `zero-data-retention` details (G9, G10, Q3).
- `forceLoginMethod` / `forceLoginOrgUUID` allowed values (F4).
- Behaviour of `--setting-sources` against managed settings (E3).
- `disable-model-invocation` in a command file (prompts/README.md).
