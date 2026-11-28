import type { Command } from 'commander';

/**
 * The CLI registration seam (T48, SPEC phase 3 section 0.4). A feature ships a pure handler that returns a CommandResult and a
 * `register<Feature>(ctx)` function that wires it to commander. src/cli/index.ts only builds the CliContext and calls the register functions.
 * Handlers never call process.exit and never print; ctx.run prints the result, sets process.exitCode and fills the audit summary.
 */
export interface CommandResult {
  exitCode: 0 | 1 | 2;
  /** JSON-serialisable; printed as indented JSON on stdout when defined. */
  stdout?: unknown;
  /** Printed as is (text, csv, jsonl) instead of JSON. */
  stdoutText?: string;
  /** Each line is printed on stderr as "nexus: <line>". */
  stderr?: string[];
  /** Existing closed audit-summary fields only. */
  summary?: { filesScanned?: number; edits?: number };
}

export interface CliContext {
  program: Command;
  /** Adds the global --audit-log and -q/--quiet options to a command. */
  withAudit(cmd: Command): Command;
  /** Runs a handler, prints its result, sets process.exitCode and the audit summary. A thrown Error prints "nexus: <message>" and exits 2. */
  run(fn: () => CommandResult | Promise<CommandResult>): Promise<void>;
}
