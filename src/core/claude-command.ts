/**
 * The exact text of the /nexus-upgrade command file (UX design 04 section 7). Generated from that section; plain text, LF, ASCII.
 * The launcher is `nexus.cmd` on PATH (04 section 2). A different launcher can be given to claudeCommandText().
 */
export const CLAUDE_COMMAND_LINES: readonly string[] = [
  "---",
  "description: Guided NEXUS upgrade of the current service to Node 24 (dry run first)",
  "disable-model-invocation: true",
  "---",
  "You are helping an engineer upgrade the service in the current folder to Node 24 with NEXUS.",
  "The rules in CLAUDE.local.md (or CLAUDE.md) apply and win over anything below. The engineer is accountable.",
  "",
  "Arguments from the engineer: $ARGUMENTS",
  "Parameters (ask for any that are missing, never guess): SERVICE_DIR (default: the current folder),",
  "TICKET, NEXUS launcher (default: nexus.cmd on PATH).",
  "",
  "Do exactly this, in order. Stop and report at the first problem.",
  "",
  "1. Run: nexus.cmd doctor --project \"<SERVICE_DIR>\" --format text",
  "   Show the engineer the lines marked FAIL or WARN and their \"Fix:\" lines. If anything is FAIL, stop.",
  "",
  "2. Run: nexus.cmd upgrade --project \"<SERVICE_DIR>\" --ticket <TICKET> --no-input --json",
  "   Parse the single JSON document it prints. Do not parse any other text.",
  "   Exit codes: 0 finished or paused, 1 a gate is red, 2 refused or error.",
  "",
  "3. Tell the engineer, in at most 10 plain lines: the verdict (GREEN, AMBER or RED) and its reason,",
  "   the path (for example 18 to 20 to 22 to 24) and which hop this run covered, what NEXUS changed or would",
  "   change (counts and file names only), which gates are not green, and the \"next\" hint from the JSON.",
  "",
  "4. If status is \"blocked\" or \"refused\": quote errors[0].code, errors[0].title and errors[0].fix.",
  "   Do NOT run any flag that overrides a gate (--yes, --accept-dep, --accept-baseline-failure, --restart,",
  "   --force). Ask the engineer what to do. If a code is unfamiliar, run: nexus.cmd explain <code>",
  "",
  "5. If status is \"planned\": say that applying is done by the engineer, not by you: they run the VS Code task",
  "   \"NEXUS: upgrade --apply (changes files, asks y/N)\" and type y. Wait for them to say it is done, then go",
  "   back to step 2 (NEXUS resumes at the next hop). Never run --apply or --commit yourself.",
  "",
  "6. For each item in openItems (REVIEW, UNPROVEN, FINDING, CERT):",
  "   - If \"recipe\" is not null, it belongs to NEXUS. Do not edit it by hand. Re-run step 2.",
  "   - Otherwise handle ONE item per turn: read that file around the given line, explain the risk in plain",
  "     words, propose the smallest change as a diff in the chat, and wait for approval. After approval make the",
  "     edit, run the project's own tests only if the engineer approves, and make one local commit for this item.",
  "   - Items of kind RUNTIME (declarations still naming an old Node) and DEPENDENCY are NEXUS's or the",
  "     engineer's: say so and point at \"--bump-runtime\" or the dependency upgrade stage; do not edit them.",
  "   - Never touch business logic, tests, CI, Dockerfile, engines or .nvmrc without a named approval.",
  "",
  "7. When status is \"complete\": read <evidence>/upgrade/service-report.md (the path is in the JSON under",
  "   evidence.dir), show the engineer the verdict banner and the \"needs a human\" list, and remind them that the",
  "   sign-off block is theirs to complete. Nothing is pushed by you or by NEXUS.",
  "",
  "Never print or open .npmrc, .env, keys or certificates. Never claim a stage passed unless the JSON says so.",
];

/** The file text. `launcher` replaces every `nexus.cmd` (default: nexus.cmd on PATH). The result ends with one LF. */
export function claudeCommandText(launcher = 'nexus.cmd'): string {
  const text = CLAUDE_COMMAND_LINES.join('\n').split('nexus.cmd').join(launcher);
  return text + '\n';
}
