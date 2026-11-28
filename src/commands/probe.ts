import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import { resolveOut, SafeOutError } from '../core/safe-out.js';
import { diffProbes, readProbeFile, runRuntimeProbe } from '../core/runtime-probe.js';

export function runProbeCommand(opts: { nodeBin?: string; out?: string }): CommandResult {
  const report = runRuntimeProbe({ nodeBin: opts.nodeBin });
  if (opts.out) {
    let dest: string;
    try {
      dest = resolveOut(opts.out, { projectDirs: [], allowMissingParent: true, overwrite: true });
    } catch (e) {
      const code = e instanceof SafeOutError ? e.code : 'NX-E106';
      const msg = e instanceof Error ? e.message : String(e);
      return { exitCode: 2, stdout: { error: code, message: msg }, stderr: [msg] };
    }
    writeOutputAtomic(dest, Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8'));
  }
  return { exitCode: 0, stdout: report, summary: { filesScanned: 0 } };
}

export function runProbeDiffCommand(oldFile: string, newFile: string): CommandResult {
  const oldProbe = readProbeFile(path.resolve(oldFile));
  const newProbe = readProbeFile(path.resolve(newFile));
  const diff = diffProbes(oldProbe, newProbe);
  return { exitCode: 0, stdout: diff, summary: { filesScanned: 2 } };
}
