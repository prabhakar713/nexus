// PostToolUse / PostToolUseFailure hook (NEXUS phase 3, T47). Copy of this file: data/claude/hooks/audit-log.mjs (a test keeps the two identical).
// Appends one JSON line per tool call to  $NEXUS_EVIDENCE_DIR/claude-tool-audit.jsonl  so that the evidence folder holds a record of what the agent
// ran that does not depend on the agent writing it down.
//
// What it records: timestamp, session id, hook event, tool name, tool_use_id, working directory, duration, the shell command text (Bash/PowerShell)
// or the file path (Read/Edit/Write), outcome by event name, and the SIZE of the tool response. It never records tool output, file contents or
// environment variables.
//
// Phase 3 changes against the draft in ops/claude-setup/hooks:
//   - credentials typed into a command line are masked before the line is written (user:password@host in a URL, Bearer tokens, token=/password=/secret=/apikey= values);
//   - a command longer than 2000 characters is cut (the response size is still recorded);
//   - nothing is written when the evidence folder is inside a git work tree (evidence lives OUTSIDE the repository);
//   - a BOM in front of the JSON is accepted.
//
// What it does NOT record: a numeric exit code. A Bash exit code field in the hook input is UNCONFIRMED (CONFIRMED-FACTS C6). "failure" means Claude Code
// fired PostToolUseFailure for the call.
//
// The hook never blocks (always exits 0). If NEXUS_EVIDENCE_DIR is unset or relative it does nothing. Compatible with Node 14 and later syntax.

import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { join, isAbsolute, dirname } from 'path';

const MAX_COMMAND = 2000;

function mask(text) {
  return String(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]*@/gi, '$1***:***@')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi, '$1 ***')
    .replace(/((?:token|password|passwd|secret|api[_-]?key|authorization)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"']+)/gi, '$1***');
}

function insideGitWorkTree(dir) {
  let d = dir;
  for (let i = 0; i < 64; i++) {
    if (existsSync(join(d, '.git'))) return true;
    const up = dirname(d);
    if (up === d) return false;
    d = up;
  }
  return true;
}

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (c) { data += c; });
process.stdin.on('end', function () {
  try {
    const dir = process.env.NEXUS_EVIDENCE_DIR;
    if (!dir || !isAbsolute(dir)) process.exit(0);
    if (insideGitWorkTree(dir)) process.exit(0);
    const input = JSON.parse(data.replace(/^\uFEFF/, ''));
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
    if (typeof ti.command === 'string') line.command = mask(ti.command.length > MAX_COMMAND ? ti.command.slice(0, MAX_COMMAND) : ti.command);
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
