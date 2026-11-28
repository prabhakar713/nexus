import type { CliContext } from '../core/cmd.js';
import { verifyAuditLog } from '../core/audit.js';
import { redactSecrets } from '../core/egress.js';

export function registerAudit(ctx: CliContext): void {
  const audit = ctx.program
    .command('audit')
    .description('Verify tamper-evident hash-chained audit logs written by --audit-log.');

  audit
    .command('verify <file>')
    .description('Verify every seq, prev, and SHA-256 hash in a NEXUS audit JSONL file.')
    .option('--anchor <sha256>', 'external trusted hash that must exist in the verified chain')
    .action((file: string, opts: { anchor?: string }) => {
      return ctx.run(() => {
        try {
          const res = verifyAuditLog(file, { anchor: opts.anchor });
          return {
            exitCode: res.ok ? 0 : 2,
            stdout: res,
            ...(res.ok ? {} : { stderr: res.problems.map((p) => `${p.code} line ${p.line}: ${p.detail}`) }),
            summary: {},
          };
        } catch (e) {
          return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
        }
      });
    });
}
