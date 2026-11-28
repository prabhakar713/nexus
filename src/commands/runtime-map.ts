import type { CommandResult } from '../core/cmd.js';
import { buildRuntimeMap } from '../core/runtime-map.js';
import { assertProjectDir } from '../core/project-dir.js';
import { redactSecrets } from '../core/egress.js';
import { TARGET_MAJOR } from '../core/target.js';

export async function runRuntimeMapCommand(projectDir: string, opts: { target?: string }): Promise<CommandResult> {
  try {
    assertProjectDir(projectDir);
    const target = opts.target !== undefined ? Number(opts.target) : TARGET_MAJOR;
    if (!Number.isInteger(target) || target < 14 || target > 30) {
      return { exitCode: 2, stderr: ['--target must be an integer between 14 and 30'], summary: {} };
    }
    const report = await buildRuntimeMap(projectDir, target);
    return { exitCode: 0, stdout: report, summary: {} };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}
