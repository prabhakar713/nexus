import type { CommandResult } from '../core/cmd.js';
import { checkGuardBaseline, initGuardBaseline } from '../core/guard.js';
import { assertProjectDir } from '../core/project-dir.js';
import { redactSecrets } from '../core/egress.js';

export async function runGuardInitCommand(
  projectDir: string,
  opts: { baseline: string; expires?: string; today?: string },
): Promise<CommandResult> {
  try {
    assertProjectDir(projectDir);
    const res = await initGuardBaseline(projectDir, opts.baseline, opts);
    return { exitCode: 0, stdout: res, summary: {} };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}

export async function runGuardCheckCommand(
  projectDir: string,
  opts: { baseline: string; today?: string; failOnInconclusive?: boolean },
): Promise<CommandResult> {
  try {
    assertProjectDir(projectDir);
    const res = await checkGuardBaseline(projectDir, opts.baseline, opts);
    return { exitCode: res.ok ? 0 : 1, stdout: res, summary: {} };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}
