// Status (T31): the output file and the "sizes, never content" rule were run under Node 24 (test/ops-kit.test.ts). NOT run inside Claude Code.
//
// PostToolUse / PostToolUseFailure hook: appends one JSON line per tool call to
//   $NEXUS_EVIDENCE_DIR/claude-tool-audit.jsonl
// so that the evidence folder holds a record of what the agent ran that does not depend on the agent writing it down.
//
// What it records: timestamp, session id, hook event, tool name, tool_use_id, working directory, duration,
// the shell command text (Bash/PowerShell) or the file path (Read/Edit/Write), outcome by event name, and the
// SIZE of the tool response. It never records tool output, file contents, or environment variables.
//
// What it does NOT record: a numeric exit code. A Bash exit code field in the hook input is UNCONFIRMED
// (CONFIRMED-FACTS C6). "failure" means Claude Code fired PostToolUseFailure for the call.
//
// Caution: a command line can contain a secret if someone types one into it. Review the log before it leaves
// the VDI (templates/what-may-leave-the-vdi.md).
//
// The hook never blocks (always exits 0). If NEXUS_EVIDENCE_DIR is unset or relative it does nothing.
// Compatible with Node 14 and later syntax.

import { appendFileSync, mkdirSync } from 'fs';
import { join, isAbsolute } from 'path';

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (c) { data += c; });
process.stdin.on('end', function () {
  try {
    const dir = process.env.NEXUS_EVIDENCE_DIR;
    if (!dir || !isAbsolute(dir)) process.exit(0);
    const input = JSON.parse(data);
    const ti = input.tool_input || {};
    const line = {
      ts: new Date().toISOString(),
      session_id: input.session_id,
      event: input.hook_event_name,
      tool: input.tool_name,
      tool_use_id: input.tool_use_id,
      cwd: input.cwd,
      duration_ms: input.duration_ms,
      outcome: input.hook_event_name === 'PostToolUseFailure' ? 'failure' : 'success',
    };
    if (typeof ti.command === 'string') line.command = ti.command;
    if (typeof ti.file_path === 'string') line.file_path = ti.file_path;
    if (input.tool_response !== undefined) {
      try { line.response_chars = JSON.stringify(input.tool_response).length; } catch (e) { /* ignore */ }
    }
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'claude-tool-audit.jsonl'), JSON.stringify(line) + '\n', 'utf8');
  } catch (e) {
    // never block the session because of logging
  }
  process.exit(0);
});
