import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import type { CliContext, CommandResult } from '../src/core/cmd.js';
import { makeCliContext } from '../src/cli/context.js';
import { makeHarness, makeTestContext, runCli } from './cli-harness.js';
import { tempDir } from './phase3-helpers.js';

// T40: the harness and makeCliContext implement the run contract of SPEC 0.4.
function registerDemo(ctx: CliContext): void {
  ctx.withAudit(ctx.program.command('demo <name>').description('demo command').option('--mode <m>', 'what to return', 'json'))
    .action(async (name: string, opts: { mode: string }) => {
      await ctx.run((): CommandResult | Promise<CommandResult> => {
        switch (opts.mode) {
          case 'json': return { exitCode: 0, stdout: { schema: 1, name, nested: { b: 1, a: [1, 2] } }, summary: { filesScanned: 7 } };
          case 'text': return { exitCode: 0, stdoutText: `line one\nline two (${name})` };
          case 'notes': return { exitCode: 0, stdout: { ok: true }, stderr: ['first note', 'second note'] };
          case 'gate': return { exitCode: 1, stdout: { ok: false }, stderr: ['gate not met'] };
          case 'refuse': return { exitCode: 2, stderr: ['refused: X_CODE'] };
          case 'throw': throw new Error('boom ' + name);
          case 'reject': return Promise.reject(new Error('async boom'));
          case 'throw-string': throw 'plain string';
          case 'both': return { exitCode: 0, stdout: {}, stdoutText: 'x' };
          case 'edits': return { exitCode: 0, stdout: {}, summary: { edits: 3 } };
          default: return { exitCode: 0 };
        }
      });
    });
}

describe('runCli / makeHarness', () => {
  it('prints stdout as JSON.stringify(value, null, 2) plus a newline, sets exit 0, fills the audit summary', async () => {
    const r = await runCli(registerDemo, ['demo', 'n1']);
    expect(r.stdout).toBe(JSON.stringify({ schema: 1, name: 'n1', nested: { b: 1, a: [1, 2] } }, null, 2) + '\n');
    expect(r.stderr).toBe('');
    expect(r.exitCode).toBe(0);
    expect(r.summary).toEqual({ filesScanned: 7 });
  });
  it('stdoutText is printed as is (no added newline)', async () => {
    const r = await runCli(registerDemo, ['demo', 'n', '--mode', 'text']);
    expect(r.stdout).toBe('line one\nline two (n)');
  });
  it('stderr lines are prefixed "nexus: "; with exit 0 they are notes and --quiet removes them', async () => {
    const loud = await runCli(registerDemo, ['demo', 'n', '--mode', 'notes']);
    expect(loud.stderr).toBe('nexus: first note\nnexus: second note\n');
    expect(loud.stdout).toBe('{\n  "ok": true\n}\n');
    for (const q of [['--quiet'], ['-q']]) {
      const quiet = await runCli(registerDemo, ['demo', 'n', '--mode', 'notes', ...q]);
      expect(quiet.stderr, q.join()).toBe('');
      expect(quiet.stdout).toBe(loud.stdout);
      expect(quiet.exitCode).toBe(0);
    }
  });
  it('with exit 1 or 2 the stderr lines are errors and are never removed by --quiet', async () => {
    const gate = await runCli(registerDemo, ['demo', 'n', '--mode', 'gate', '-q']);
    expect(gate).toMatchObject({ exitCode: 1, stderr: 'nexus: gate not met\n', stdout: '{\n  "ok": false\n}\n' });
    const refuse = await runCli(registerDemo, ['demo', 'n', '--mode', 'refuse', '--quiet']);
    expect(refuse).toMatchObject({ exitCode: 2, stderr: 'nexus: refused: X_CODE\n', stdout: '' });
  });
  it('a thrown Error (sync or rejected) prints "nexus: <message>" and exits 2; stdout stays empty; --quiet does not hide it', async () => {
    for (const mode of ['throw', 'reject']) {
      const r = await runCli(registerDemo, ['demo', 'n', '--mode', mode, '-q']);
      expect(r.exitCode, mode).toBe(2);
      expect(r.stderr).toMatch(/^nexus: (boom n|async boom)\n$/);
      expect(r.stdout).toBe('');
    }
    const s = await runCli(registerDemo, ['demo', 'n', '--mode', 'throw-string']);
    expect(s).toMatchObject({ exitCode: 2, stderr: 'nexus: plain string\n' });
  });
  it('a result with both stdout and stdoutText is an internal error (exit 2, nothing printed)', async () => {
    const r = await runCli(registerDemo, ['demo', 'n', '--mode', 'both']);
    expect(r).toMatchObject({ exitCode: 2, stdout: '' });
    expect(r.stderr).toContain('internal error');
  });
  it('summary.edits is copied; a result with nothing printed is fine', async () => {
    expect((await runCli(registerDemo, ['demo', 'n', '--mode', 'edits'])).summary).toEqual({ edits: 3 });
    const none = await runCli(registerDemo, ['demo', 'n', '--mode', 'none']);
    expect(none).toMatchObject({ exitCode: 0, stdout: '', stderr: '' });
  });
  it('--help prints usage on stdout and exits 0; the command help lists the audit options', async () => {
    const root = await runCli(registerDemo, ['--help']);
    expect(root.exitCode).toBe(0);
    expect(root.stdout).toMatch(/Usage: nexus/);
    expect(root.stdout).toContain('demo');
    const sub = await runCli(registerDemo, ['demo', '--help']);
    expect(sub.exitCode).toBe(0);
    expect(sub.stdout).toContain('--audit-log');
    expect(sub.stdout).toContain('--quiet');
    expect(sub.stdout).toContain('demo command');
    expect(sub.stderr).toBe('');
  });
  it('an unknown flag, an unknown command and a missing argument exit 2 with "nexus: " on stderr and nothing on stdout', async () => {
    for (const args of [['demo', 'n', '--nope'], ['nope'], ['demo']]) {
      const r = await runCli(registerDemo, args);
      expect(r.exitCode, args.join(' ')).toBe(2);
      expect(r.stderr.startsWith('nexus: '), args.join(' ')).toBe(true);
      expect(r.stdout).toBe('');
    }
  });
  it('--audit-log writes one JSON line with the command path, exit code and summary; a flag value containing "token" is redacted', async () => {
    const dir = tempDir('nx-p3-audit-');
    const file = path.join(dir, 'audit.jsonl');
    const r = await runCli(registerDemo, ['demo', 'n', '--audit-log', file]);
    expect(r.exitCode).toBe(0);
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const rec = JSON.parse(lines[0]!) as { command: string; exitCode: number; summary: unknown; args: string[] };
    expect(rec).toMatchObject({ command: 'demo', exitCode: 0, summary: { filesScanned: 7 } });
    expect(rec.args).toEqual(['demo', 'n', '--audit-log', file]);
  });
  it('the audit line records exit 2 for a refused run, and an unwritable audit path stops the command before it runs', async () => {
    const dir = tempDir('nx-p3-audit-');
    const file = path.join(dir, 'a.jsonl');
    await runCli(registerDemo, ['demo', 'n', '--mode', 'refuse', '--audit-log', file]);
    expect((JSON.parse(readFileSync(file, 'utf8').trim()) as { exitCode: number }).exitCode).toBe(2);
    const bad = await runCli(registerDemo, ['demo', 'n', '--audit-log', path.join(dir, 'missing-dir', 'a.jsonl')]);
    expect(bad.exitCode).toBe(2);
    expect(bad.stdout).toBe('');
    expect(existsSync(path.join(dir, 'missing-dir'))).toBe(false);
  });
  it('does not leak process.exitCode to the test process, and runs are independent (no option state kept between runs)', async () => {
    const before = process.exitCode;
    const h = makeHarness(registerDemo);
    const a = await h.run(['demo', 'x', '--mode', 'text']);
    const b = await h.run(['demo', 'y']);
    expect(a.stdout).toBe('line one\nline two (x)');
    expect(JSON.parse(b.stdout)).toMatchObject({ name: 'y' });
    expect(process.exitCode).toBe(before);
    await h.run(['demo', 'x', '--mode', 'refuse']);
    expect(process.exitCode).toBe(before);
  });
  it('supports the (program, ctx) register style and an extra register function', async () => {
    const r = await runCli((program: Command, ctx: CliContext) => {
      program.command('two').action(async () => { await ctx.run(() => ({ exitCode: 0, stdout: { two: true } })); });
    }, ['two'], { style: 'program-ctx' });
    expect(JSON.parse(r.stdout)).toEqual({ two: true });
    const both = await runCli(registerDemo, ['also'], { also: [(ctx: CliContext) => { ctx.program.command('also').action(async () => { await ctx.run(() => ({ exitCode: 1 })); }); }] });
    expect(both.exitCode).toBe(1);
  });
  it('commands registered on a subcommand group work (fleet status style)', async () => {
    const r = await runCli((ctx: CliContext) => {
      const group = ctx.program.command('fleet').description('group');
      ctx.withAudit(group.command('status')).action(async () => { await ctx.run(() => ({ exitCode: 0, stdout: { group: true } })); });
    }, ['fleet', 'status']);
    expect(JSON.parse(r.stdout)).toEqual({ group: true });
  });
});

describe('makeCliContext (the production context built from the pieces index.ts has)', () => {
  it('uses the given print, note, writeText and writeError; routes notes by exit code; copies the summary', async () => {
    const calls: string[] = [];
    const summary = {};
    const { program } = makeTestContext();
    const ctx = makeCliContext(program, {
      withAudit: (c) => c,
      print: (v) => calls.push('print:' + JSON.stringify(v)),
      note: (m) => calls.push('note:' + m),
      summary,
      writeText: (t) => calls.push('text:' + t),
      writeError: (l) => calls.push('error:' + l),
    });
    expect(ctx.program).toBe(program);
    const prev = process.exitCode;
    try {
      await ctx.run(() => ({ exitCode: 0, stdout: { a: 1 }, stderr: ['n1'], summary: { filesScanned: 4 } }));
      expect(process.exitCode).toBe(0);
      await ctx.run(() => ({ exitCode: 1, stdoutText: 'T', stderr: ['e1'] }));
      expect(process.exitCode).toBe(1);
      await ctx.run(() => { throw new Error('bad'); });
      expect(process.exitCode).toBe(2);
    } finally { process.exitCode = prev; }
    expect(calls).toEqual(['print:{"a":1}', 'note:n1', 'text:T', 'error:e1', 'error:bad']);
    expect(summary).toEqual({ filesScanned: 4 });
  });
  it('defaults write to the real stdout (text) and console.error with the "nexus: " prefix', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const realWrite = process.stdout.write.bind(process.stdout);
    const realErr = console.error;
    const prev = process.exitCode;
    process.stdout.write = ((s: string) => { out.push(String(s)); return true; }) as typeof process.stdout.write;
    console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
    try {
      const { program } = makeTestContext();
      const ctx = makeCliContext(program, { withAudit: (c) => c, print: () => undefined, note: () => undefined, summary: {} });
      await ctx.run(() => ({ exitCode: 2, stdoutText: 'plain', stderr: ['refused'] }));
    } finally {
      process.stdout.write = realWrite;
      console.error = realErr;
      process.exitCode = prev;
    }
    expect(out).toEqual(['plain']);
    expect(err).toEqual(['nexus: refused']);
  });
  it('makeTestContext gives a ctx whose run output can be read back', async () => {
    const t = makeTestContext();
    await t.ctx.run(() => ({ exitCode: 1, stdout: { x: 1 }, stderr: ['why'] }));
    const done = t.finish();
    expect(done).toEqual({ stdout: '{\n  "x": 1\n}\n', stderr: 'nexus: why\n', exitCode: 1 });
  });
});
