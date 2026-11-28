import { Command, CommanderError } from 'commander';
import { appendAudit, assertAuditWritable, buildAuditRecord, type AuditSummary } from '../src/core/audit.js';
import type { CliContext } from '../src/core/cmd.js';
import { makeCliContext } from '../src/cli/context.js';

/**
 * A throwaway CLI for unit-testing a `register*` function and its handlers without src/cli/index.ts (T40).
 * It builds a fresh commander Program per run, the same way main() does (exitOverride, usage text routed to stdout, errors as "nexus: <message>" with exit 2,
 * --audit-log and -q/--quiet through withAudit, the audit line written in the end), and a CliContext through the REAL makeCliContext, so
 * `ctx.run` behaves as the production one: JSON printed with JSON.stringify(value, null, 2), stdoutText as is, stderr lines prefixed "nexus: ",
 * process.exitCode = result.exitCode, a thrown Error printed as "nexus: <message>" with exit 2.
 *
 * Nothing touches the real stdout, stderr or the final process.exitCode (it is saved and restored), so it is safe inside vitest.
 *
 *   const r = await runCli(registerInventory, ['inventory', dir, '--out', file]);
 *   expect(r.exitCode).toBe(0); expect(JSON.parse(r.stdout)).toMatchObject({ ... });
 *
 * `register` is `(ctx: CliContext) => void` (SPEC 0.4). A `(program, ctx)` style function is supported with `style: 'program-ctx'`.
 */
export type RegisterFn = (ctx: CliContext) => void;
export type RegisterFnProgramCtx = (program: Command, ctx: CliContext) => void;

export interface RunCliOptions {
  /** How the register function takes its arguments (default "ctx"). */
  style?: 'ctx' | 'program-ctx';
  /** Extra register functions run after the main one (for example a second feature). */
  also?: RegisterFn[];
}

export interface CliRun {
  /** Everything printed on stdout (JSON, text, help, usage). */
  stdout: string;
  /** Everything printed on stderr (each line "nexus: ..." as in production). */
  stderr: string;
  exitCode: number;
  /** The audit summary the command filled (filesScanned, edits). */
  summary: AuditSummary;
  /** The audit line that was appended when --audit-log was given (parsed), else undefined. */
  audit?: Record<string, unknown>;
  /** The audit log path, when given. */
  auditFile?: string;
}

function argValue(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === flag) { const n = args[i + 1]; if (n && !n.startsWith('-')) return n; }
    else if (a.startsWith(flag + '=')) return a.slice(flag.length + 1);
  }
  return undefined;
}

function commandPath(cmd: Command): string {
  const parts: string[] = [];
  let cur: Command | null = cmd;
  while (cur && cur.parent) { parts.push(cur.name()); cur = cur.parent; }
  return parts.reverse().join(' ') || 'nexus';
}

function withAudit(cmd: Command): Command {
  return cmd
    .option('--audit-log <path>', 'append one JSON audit line per run (env NEXUS_AUDIT_LOG)')
    .option('-q, --quiet', 'suppress the banner and informational notes only. Errors, results and exit codes are never affected.');
}

/** Run `args` (everything after "nexus", for example ['fleet', 'status', '--fleet', dir]) against a fresh program with `register` applied. */
export async function runCli(register: RegisterFn | RegisterFnProgramCtx, args: string[], opts: RunCliOptions = {}): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const summary: AuditSummary = {};
  const quiet = args.some((a) => a === '--quiet' || a === '-q');
  const auditFile = argValue(args, '--audit-log') ?? (process.env.NEXUS_AUDIT_LOG || undefined);
  const prevExit = process.exitCode;
  process.exitCode = 0;
  const started = Date.now();

  const program = new Command();
  program.name('nexus').exitOverride();
  program.configureOutput({ writeOut: (s) => { stdout += s; }, writeErr: () => { /* usage text is reprinted as nexus: */ } });
  program.option('--audit-log <path>', 'append one JSON audit line per run (env NEXUS_AUDIT_LOG)');
  program.option('-q, --quiet', 'suppress informational notes only');
  let commandName = 'nexus';
  let auditOk = false;
  program.hook('preAction', (_this, action) => {
    commandName = commandPath(action);
    if (auditFile) { assertAuditWritable(auditFile); auditOk = true; }
  });

  const ctx = makeCliContext(program, {
    withAudit,
    print: (value) => { stdout += JSON.stringify(value, null, 2) + '\n'; },
    note: (message) => { if (!quiet) stderr += 'nexus: ' + message + '\n'; },
    summary,
    writeText: (text) => { stdout += text; },
    writeError: (line) => { stderr += 'nexus: ' + line + '\n'; },
  });

  try {
    if (opts.style === 'program-ctx') (register as RegisterFnProgramCtx)(program, ctx);
    else (register as RegisterFn)(ctx);
    for (const r of opts.also ?? []) r(ctx);
    await program.parseAsync(args, { from: 'user' });
  } catch (e) {
    if (e instanceof CommanderError) {
      if (e.code === 'commander.helpDisplayed' || e.code === 'commander.version' || e.code === 'commander.help') process.exitCode = e.exitCode;
      else { stderr += 'nexus: ' + e.message + '\n'; process.exitCode = 2; }
    } else {
      stderr += 'nexus: ' + (e instanceof Error ? e.message : String(e)) + '\n';
      process.exitCode = 2;
    }
  } finally {
    if (auditFile && auditOk) {
      try {
        appendAudit(auditFile, buildAuditRecord({ command: commandName, args, exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0, durationMs: Date.now() - started, summary }));
      } catch (e) {
        stderr += 'nexus: ' + (e instanceof Error ? e.message : String(e)) + '\n';
        process.exitCode = 2;
      }
    }
  }
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : Number(process.exitCode ?? 0);
  process.exitCode = prevExit;
  return { stdout, stderr, exitCode, summary, auditFile };
}

/**
 * A harness bound to one register function: `h.run([...args])` builds a fresh program each time (commander keeps option state between parses, so a
 * program is never reused).
 */
export function makeHarness(register: RegisterFn | RegisterFnProgramCtx, opts: RunCliOptions = {}): {
  run(args: string[]): Promise<CliRun>;
} {
  return { run: (args) => runCli(register, args, opts) };
}

/**
 * The lower-level piece: a CliContext on a throwaway program with captured output, for tests that call `ctx.run(handler)` directly.
 * `finish()` returns what was captured and restores process.exitCode.
 */
export function makeTestContext(): {
  ctx: CliContext;
  program: Command;
  summary: AuditSummary;
  finish(): { stdout: string; stderr: string; exitCode: number };
} {
  let stdout = '';
  let stderr = '';
  const summary: AuditSummary = {};
  const prev = process.exitCode;
  process.exitCode = 0;
  const program = new Command().name('nexus').exitOverride();
  program.configureOutput({ writeOut: (s) => { stdout += s; }, writeErr: () => { /* reprinted as nexus: */ } });
  const ctx = makeCliContext(program, {
    withAudit,
    print: (v) => { stdout += JSON.stringify(v, null, 2) + '\n'; },
    note: (m) => { stderr += 'nexus: ' + m + '\n'; },
    summary,
    writeText: (t) => { stdout += t; },
    writeError: (l) => { stderr += 'nexus: ' + l + '\n'; },
  });
  return {
    ctx, program, summary,
    finish: () => {
      const exitCode = typeof process.exitCode === 'number' ? process.exitCode : Number(process.exitCode ?? 0);
      process.exitCode = prev;
      return { stdout, stderr, exitCode };
    },
  };
}
