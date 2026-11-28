import type { CommandResult } from '../core/cmd.js';
import { analyseWorkspaces } from '../core/workspaces.js';
import { assertProjectDir } from '../core/project-dir.js';
import { redactSecrets } from '../core/egress.js';

export async function runWorkspaceCommand(projectDir: string): Promise<CommandResult> {
  try {
    assertProjectDir(projectDir);
    const report = await analyseWorkspaces(projectDir);
    return { exitCode: 0, stdout: report, summary: {} };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}
