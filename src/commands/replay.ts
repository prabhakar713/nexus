import type { CommandResult } from '../core/cmd.js';
import { runDifferentialReplay } from '../core/replay.js';
import { assertProjectDir } from '../core/project-dir.js';

export interface ReplayCmdOpts {
  project: string;
  requests: string;
  out: string;
  oldNode: string;
  newNode?: string;
  start: string;
  health?: string;
  service?: string;
  allowSynthetic?: boolean;
}

export async function runReplayCommand(opts: ReplayCmdOpts): Promise<CommandResult> {
  assertProjectDir(opts.project);
  const report = await runDifferentialReplay({
    project: opts.project,
    requests: opts.requests,
    out: opts.out,
    oldNode: opts.oldNode,
    newNode: opts.newNode ?? process.execPath,
    startCommand: opts.start,
    healthPath: opts.health,
    serviceName: opts.service,
    allowSynthetic: opts.allowSynthetic,
  });
  return {
    exitCode: report.verdict === 'CLEAN' ? 0 : 1,
    stdout: report,
    summary: { filesScanned: report.compare.scenarioCount },
  };
}
