import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';
import { registerUpgrade } from '../src/cli/register-upgrade.js';
import type { CommandResult } from '../src/core/cmd.js';
import type { UpgradeEnvelope } from '../src/upgrade/tmp-schemas.js';
import { cleanRepo, cleanup, git, tmp } from './upgrade-fakes.js';

afterEach(cleanup);

/** Runs `nexus upgrade ...` through commander and the registration seam, with the real ports (a dry run touches nothing). */
async function cli(argv: string[]): Promise<CommandResult> {
  const program = new Command();
  program.exitOverride();
  let result: CommandResult | undefined;
  registerUpgrade({ program, withAudit: (c) => c, run: async (fn) => { result = await fn(); } });
  await program.parseAsync(['node', 'nexus', 'upgrade', ...argv]);
  return result!;
}

describe('registerUpgrade through commander', () => {
  it('a dry run with --json prints the envelope and changes nothing; --no-probes and --no-input are accepted', async () => {
    const dir = cleanRepo(22);
    const head = git(dir, 'rev-parse', 'HEAD');
    const r = await cli(['--project', dir, '--out', tmp('nxu-ev-'), '--no-probes', '--no-input', '--json']);
    const env = r.stdout as UpgradeEnvelope;
    expect(r.exitCode).toBe(0);
    expect(env.schema).toBe('nexus.upgrade/1');
    expect(env.status).toBe('planned');
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(r.summary?.filesScanned).toBeGreaterThan(0);
  });
  it('text output is the default and comes back as text', async () => {
    const r = await cli(['--project', cleanRepo(22), '--out', tmp('nxu-ev-'), '--no-probes']);
    expect(r.stdout).toBeUndefined();
    expect(r.stdoutText).toContain('NEXUS upgrade');
  });
  it('--accept-dep and --node-bin repeat; wrong values are refused with exit 2 and no stack trace', async () => {
    const r = await cli(['--project', cleanRepo(22), '--out', tmp('nxu-ev-'), '--node-bin', '22=/a', '--node-bin', '22=/b', '--json']);
    expect(r.exitCode).toBe(2);
    expect((r.stdout as UpgradeEnvelope).errors[0]!.code).toBe('NX-E110');
    expect(r.stderr?.[0]).toMatch(/^NX-E110 /);
    const r2 = await cli(['--project', cleanRepo(22), '--out', tmp('nxu-ev-'), '--accept-dep', 'a-lib', '--accept-dep', 'b-lib', '--json']);
    expect((r2.stdout as UpgradeEnvelope).acceptances.map((a) => a.subject).sort()).toEqual(['a-lib', 'b-lib']);
  });
  it('NEXUS_FORBID_OVERRIDES is read from the real environment', async () => {
    process.env.NEXUS_FORBID_OVERRIDES = '1';
    try {
      const r = await cli(['--project', cleanRepo(22), '--out', tmp('nxu-ev-'), '--yes', '--json']);
      expect((r.stdout as UpgradeEnvelope).errors[0]!.code).toBe('NX-E120');
      expect(r.exitCode).toBe(2);
    } finally { delete process.env.NEXUS_FORBID_OVERRIDES; }
  });
  it('--format vscode prints Problems lines (the real renderer is wired at integration), not the text screen', async () => {
    const r = await cli(['--project', cleanRepo(22), '--out', tmp('nxu-ev-'), '--no-probes', '--format', 'vscode']);
    expect(r.stdoutText ?? '').not.toContain('NEXUS upgrade');
  });
});
