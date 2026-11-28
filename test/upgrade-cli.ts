import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runUpgrade } from '../src/commands/upgrade.js';
import type { CommandResult } from '../src/core/cmd.js';
import type { UpgradeArgs } from '../src/upgrade/flags.js';
import type { UpgradePorts } from '../src/upgrade/ports.js';
import type { UpgradeEnvelope } from '../src/upgrade/tmp-schemas.js';
import { fakeClock } from './upgrade-fakes.js';

export interface Run { result: CommandResult; text: string; env: UpgradeEnvelope; exit: number; stderr: string[] }

/**
 * Local test harness (test/cli-harness.ts does not exist in this copy): runs the handler like ctx.run would, with the clock fixed and
 * standard output a plain pipe. `env` is the envelope: from stdout for --json, else read from upgrade/summary.json in the --out folder.
 */
export async function upgrade(args: UpgradeArgs, ports: Partial<UpgradePorts> = {}): Promise<Run> {
  const base: Partial<UpgradePorts> = { clock: fakeClock(), stdoutIsTTY: false, env: { HOME: '/nobody' }, platform: 'linux', ...ports };
  const result = await runUpgrade(args, base);
  const wantsJson = args.json === true || args.format === 'json';
  let env: UpgradeEnvelope | undefined;
  if (wantsJson) env = result.stdout as UpgradeEnvelope;
  else if (args.out !== undefined) {
    const f = path.join(args.out, 'upgrade', 'summary.json');
    if (existsSync(f)) env = JSON.parse(readFileSync(f, 'utf8')) as UpgradeEnvelope;
  }
  return { result, text: result.stdoutText ?? '', env: env as UpgradeEnvelope, exit: result.exitCode, stderr: result.stderr ?? [] };
}
