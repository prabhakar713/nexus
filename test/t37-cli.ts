import { Command, CommanderError } from 'commander';
import type { CliContext, CommandResult } from '../src/core/cmd.js';
import { appendAudit, buildAuditRecord, type AuditSummary } from '../src/core/audit.js';
import { registerSuggest } from '../src/cli/register-suggest.js';
import { capture } from './helpers.js';

/**
 * T37 local CLI harness (test/cli-harness.ts was not present in this copy). It builds a throwaway commander program with ONLY `suggest` registered and a
 * CliContext that behaves as the CLI seam specifies: ctx.run prints stdout (JSON, indented) or stdoutText, prints each stderr line as "nexus: <line>", sets
 * process.exitCode, treats a thrown Error as exit 2, and the --audit-log option appends one audit line with the closed summary fields.
 */
export async function runSuggestCli(args: string[]): Promise<{ out: string; err: string; code: number | undefined }> {
  const auditIdx = args.indexOf('--audit-log');
  const auditFile = auditIdx >= 0 ? args[auditIdx + 1] : undefined;
  const r = await capture(async () => {
    const program = new Command();
    program.name('nexus');
    program.exitOverride();
    program.configureOutput({ writeOut: (s) => process.stdout.write(s), writeErr: () => { /* printed by the catch below */ } });
    const summary: AuditSummary = {};
    let name = 'nexus';
    const ctx: CliContext = {
      program,
      withAudit: (cmd) => cmd.option('--audit-log <path>', 'audit').option('-q, --quiet', 'quiet'),
      run: async (fn: () => CommandResult | Promise<CommandResult>) => {
        try {
          const res = await fn();
          if (res.stdoutText !== undefined) console.log(res.stdoutText);
          else if (res.stdout !== undefined) console.log(JSON.stringify(res.stdout, null, 2));
          for (const line of res.stderr ?? []) console.error('nexus: ' + line);
          process.exitCode = res.exitCode;
          Object.assign(summary, res.summary ?? {});
        } catch (e) {
          console.error('nexus: ' + (e instanceof Error ? e.message : String(e)));
          process.exitCode = 2;
        }
      },
    };
    registerSuggest(ctx);
    program.hook('preAction', (_t, action) => { name = action.name(); });
    try {
      await program.parseAsync(['node', 'nexus', ...args]);
    } catch (e) {
      console.error('nexus: ' + (e instanceof CommanderError || e instanceof Error ? e.message : String(e)));
      process.exitCode = 2;
    }
    if (auditFile) {
      appendAudit(auditFile, buildAuditRecord({ command: name, args, exitCode: Number(process.exitCode ?? 0), durationMs: 0, summary }));
    }
  });
  return r;
}
