import type { Command } from 'commander';
import type { AuditSummary } from '../core/audit.js';
import type { CliContext, CommandResult } from '../core/cmd.js';

/**
 * Builds the real CliContext (T40; the seam of SPEC phase 3 section 0.4). The integrator calls it from src/cli/index.ts with the pieces main() already has:
 *
 *   const ctx = makeCliContext(program, { withAudit, print, note, summary });
 *   registerInventory(ctx); ...
 *
 * `ctx.run(fn)` runs a pure handler and then
 *  - prints `result.stdout` with `print` (indented JSON) or `result.stdoutText` as is (the two together are an internal error: exit 2),
 *  - prints each `result.stderr` line as "nexus: <line>": through `note` (removed by --quiet) when exitCode is 0, because then the lines are informational;
 *    directly on stderr (never removed) when exitCode is 1 or 2, because then they explain a refusal or failure,
 *  - copies `result.summary` into the audit summary and sets `process.exitCode = result.exitCode`.
 * A thrown Error prints "nexus: <message>" (never removed by --quiet) and sets exit code 2, the same as the catch in main().
 */
export interface CliContextPieces {
  /** Adds --audit-log and -q/--quiet to a command (the closure in index.ts). */
  withAudit(cmd: Command): Command;
  /** console.log(JSON.stringify(value, null, 2)) in index.ts. */
  print(value: unknown): void;
  /** Informational note on stderr, "nexus: " prefixed, removed by --quiet (index.ts `note`). */
  note(message: string): void;
  /** The audit summary object main() reads in its finally block. */
  summary: AuditSummary;
  /** Prints text as is (default process.stdout.write). */
  writeText?(text: string): void;
  /** Prints one error line on stderr, WITHOUT the prefix (default console.error('nexus: ' + line)). */
  writeError?(line: string): void;
}

export function makeCliContext(program: Command, pieces: CliContextPieces): CliContext {
  const writeText = pieces.writeText ?? ((text: string) => { process.stdout.write(text); });
  const writeError = pieces.writeError ?? ((line: string) => { console.error('nexus: ' + line); });
  return {
    program,
    withAudit: pieces.withAudit,
    async run(fn: () => CommandResult | Promise<CommandResult>): Promise<void> {
      let result: CommandResult;
      try {
        result = await fn();
        if (result.stdout !== undefined && result.stdoutText !== undefined) throw new Error('internal error: a command result has both stdout and stdoutText');
      } catch (e) {
        writeError(e instanceof Error ? e.message : String(e));
        process.exitCode = 2;
        return;
      }
      if (result.stdout !== undefined) pieces.print(result.stdout);
      else if (result.stdoutText !== undefined) writeText(result.stdoutText);
      for (const line of result.stderr ?? []) {
        if (result.exitCode === 0) pieces.note(line);
        else writeError(line);
      }
      if (result.summary?.filesScanned !== undefined) pieces.summary.filesScanned = result.summary.filesScanned;
      if (result.summary?.edits !== undefined) pieces.summary.edits = result.summary.edits;
      process.exitCode = result.exitCode;
    },
  };
}
