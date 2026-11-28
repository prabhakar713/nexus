import type { CommandResult } from '../core/cmd.js';
import { defaultPorts } from '../upgrade/default-ports.js';
import { Upgrade } from '../upgrade/engine.js';
import type { UpgradeArgs } from '../upgrade/flags.js';
import type { UpgradePorts } from '../upgrade/ports.js';

/**
 * `nexus upgrade --project <dir>` (T51 to T53). Dry run by default. Returns a CommandResult; never prints, never calls process.exit.
 * `ports` replaces any of the real ports (tests pass fakes; the CLI passes a `progress` writer).
 */
export async function runUpgrade(args: UpgradeArgs, ports?: Partial<UpgradePorts>): Promise<CommandResult> {
  const all: UpgradePorts = { ...defaultPorts(), ...(ports ?? {}) };
  const out = await new Upgrade(args, all).run();
  const env = out.envelope;
  const summary = { filesScanned: out.filesScanned, edits: out.edits };
  const lines = env.errors.map((e) => `${e.code} ${e.title}`);
  const wantJson = args.json === true || args.format === 'json';
  if (wantJson) {
    return { exitCode: env.exitCode, stdout: env, stderr: lines, summary };
  }
  if (args.format === 'vscode' && all.renderVscode) {
    return { exitCode: env.exitCode, stdoutText: all.renderVscode(env), stderr: [], summary };
  }
  return { exitCode: env.exitCode, stdoutText: out.text.endsWith('\n') ? out.text : out.text + '\n', stderr: [], summary };
}
