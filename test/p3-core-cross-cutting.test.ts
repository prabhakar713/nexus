import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext, CommandResult } from '../src/core/cmd.js';
import { egressCheck, egressRefusal } from '../src/core/egress.js';
import { listSourceFiles } from '../src/core/p3-compat.js';
import { resolveOut } from '../src/core/safe-out.js';
import { runCli } from './cli-harness.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { createFsSpy, makeServiceCopy, tempDir } from './phase3-helpers.js';

// T40: the reusable C-01..C-10 helper, proven on a tiny read-only command written the way a Phase 3 handler should be written:
// pure handler, resolveOut before any write, egressCheck before any output, never reads secret-bearing files.
function demoHandler(dir: string, out: string | undefined): Promise<CommandResult> {
  return (async () => {
    const abs = path.resolve(dir);
    const target = out === undefined ? undefined : resolveOut(out, { projectDirs: [abs] });
    const files = await listSourceFiles(abs);
    const pkg = JSON.parse(readFileSync(path.join(abs, 'package.json'), 'utf8').replace(/^\uFEFF/, '')) as { name?: string };
    const result = { schema: 1, kind: 'demo', name: pkg.name ?? null, files };
    const egress = egressCheck(result, { mode: 'strict' });
    if (!egress.ok) return { exitCode: 2, stderr: [egressRefusal(egress)] };
    if (target !== undefined) writeFileSync(target, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    return { exitCode: 0, stdout: result, summary: { filesScanned: files.length } };
  })();
}

function registerDemo(ctx: CliContext): void {
  ctx.withAudit(ctx.program.command('demo <dir>').description('demo read-only command').option('--out <file>', 'write the result here (outside the service)'))
    .action(async (dir: string, opts: { out?: string }) => { await ctx.run(() => demoHandler(dir, opts.out)); });
}

describeCrossCutting({
  name: 'demo command (read-only, resolveOut, egress)',
  command: ['demo'],
  register: registerDemo,
  args: (dir) => [dir],
  out: { flag: '--out', kind: 'file' },
  sourceFiles: ['src/core/canonical.ts', 'src/core/hashchain.ts', 'src/core/egress.ts', 'src/core/safe-out.ts', 'src/core/json-locate.ts', 'src/core/roles.ts', 'src/core/cmd.ts', 'src/cli/context.ts', 'src/core/p3-compat.ts'],
});

describe('the helper detects violations (so a pass means something)', () => {
  it('C-06: a command that opens .env or .npmrc is caught by the fs spy', async () => {
    const leaky = (ctx: CliContext): void => {
      ctx.program.command('leak <dir>').action(async (dir: string) => {
        await ctx.run(() => {
          readFileSync(path.join(dir, '.env'), 'utf8');
          return { exitCode: 0 };
        });
      });
    };
    const dir = makeServiceCopy('secret-seed-service');
    const spy = createFsSpy();
    try { await runCli(leaky, ['leak', dir]); } finally { spy.restore(); }
    expect(spy.forbiddenReads().map((c) => path.basename(c.path))).toEqual(['.env']);
  });
  it('C-05: a command that prints a seed is caught by seedsIn on its stdout', async () => {
    const leaky = (ctx: CliContext): void => {
      ctx.program.command('leak <dir>').action(async (dir: string) => {
        await ctx.run(() => ({ exitCode: 0, stdout: { src: readFileSync(path.join(dir, 'src', 'app.js'), 'utf8') } }));
      });
    };
    const r = await runCli(leaky, ['leak', makeServiceCopy('secret-seed-service')]);
    const { seedsIn } = await import('./phase3-helpers.js');
    expect(seedsIn({ stdout: r.stdout })).toEqual(['stdout contains FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E']);
  });
  it('C-04: a command that writes into the service dir is caught by the snapshot', async () => {
    const { snapshotTree, treeChangesSince } = await import('./phase3-helpers.js');
    const dir = makeServiceCopy('minimal-clean');
    const before = snapshotTree(dir);
    const leaky = (ctx: CliContext): void => {
      ctx.program.command('leak <dir>').action(async (d: string) => { await ctx.run(() => { writeFileSync(path.join(d, 'out.json'), '{}'); return { exitCode: 0 }; }); });
    };
    await runCli(leaky, ['leak', dir]);
    expect(treeChangesSince(before, dir)).toEqual(['added out.json']);
  });
  it('the demo command itself behaves: writes the out file once, refuses to overwrite it, never into the service', async () => {
    const dir = makeServiceCopy('minimal-clean');
    const out = path.join(tempDir('nx-p3-out-'), 'demo.json');
    const first = await runCli(registerDemo, ['demo', dir, '--out', out]);
    expect(first.exitCode).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ kind: 'demo' });
    const second = await runCli(registerDemo, ['demo', dir, '--out', out]);
    expect(second.exitCode).toBe(2);
    expect(second.stderr).toMatch(/^nexus: the output file .* already exists/);
  });
});
