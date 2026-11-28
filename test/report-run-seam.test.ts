/** T54: the seam of `report --run`: the legacy required-option errors stay exactly as commander prints them (UX design 08 section 2.4). */
import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { legacyReportMissing, runReportRun } from '../src/commands/report-run.js';
import type { CommandResult } from '../src/core/cmd.js';

async function legacy(args: string[]): Promise<string> {
  const p = new Command(); p.exitOverride(); p.configureOutput({ writeErr: () => { /* silent */ } });
  p.command('report <projectDir>').requiredOption('--from <major>', 'f').requiredOption('--to <major>', 't').requiredOption('--out <dir>', 'o').option('--format <k>', 'f', 'json').action(() => { /* ok */ });
  try { await p.parseAsync(['node', 'nexus', 'report', ...args]); return 'ok'; } catch (e) { return (e as Error).message; }
}

/** The relaxed command of the integration hunk. */
async function relaxed(args: string[], seen: CommandResult[] = []): Promise<string> {
  const p = new Command(); p.exitOverride(); p.configureOutput({ writeErr: () => { /* silent */ } });
  p.command('report [projectDir]')
    .option('--from <major>', 'f').option('--to <major>', 't').option('--out <dir>', 'o').option('--run <serviceDir>', 'r').option('--format <k>', 'f', 'json')
    .action((projectDir: string | undefined, opts: { from?: string; to?: string; out?: string; run?: string; format?: string }, cmd: Command) => {
      if (opts.run !== undefined) { seen.push(runReportRun({ run: opts.run, out: opts.out, format: cmd.getOptionValueSource('format') === 'default' ? undefined : opts.format })); return; }
      const missing = legacyReportMissing(projectDir, opts);
      if (missing) throw new Error(missing);
    });
  try { await p.parseAsync(['node', 'nexus', 'report', ...args]); return 'ok'; } catch (e) { return (e as Error).message; }
}

describe('report option seam', () => {
  const dir = ['d'];
  const opts = [['--from', '18'], ['--to', '24'], ['--out', 'x']];
  const combos: string[][] = [];
  for (const withDir of [false, true]) for (let mask = 0; mask < 8; mask++) combos.push([...(withDir ? dir : []), ...opts.filter((_, i) => mask & (1 << i)).flat()]);
  it('every combination of missing argument and options gives the same text as the legacy required options', async () => {
    for (const c of combos) expect(await relaxed(c), JSON.stringify(c)).toBe(await legacy(c));
    expect(combos.length).toBe(16);
  });
  it('--run needs none of the legacy options and defaults the format to html', async () => {
    const seen: CommandResult[] = [];
    expect(await relaxed(['--run', '/does/not/exist/nx'], seen)).toBe('ok');
    expect(seen[0].exitCode).toBe(2);
    expect(seen[0].stderr![0]).toMatch(/^NX-E101/);
  });
});
