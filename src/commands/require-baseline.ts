import { requireBaseline } from '../baseline/check.js';
import { BaselineError } from '../baseline/schema.js';

/**
 * `run --require-baseline <evidenceDir>` (F2-A42, A43): refuses unless `nexus baseline check` is READY for that evidence folder.
 * Throws an Error whose message is "<CODE>: <text>" (no content of any evidence file); the CLI prints it as "nexus: ..." and exits 2. Nothing is written.
 */
export function assertBaselineReady(projectDir: string, evidenceDir: string): void {
  let gate;
  try {
    gate = requireBaseline(projectDir, evidenceDir);
  } catch (e) {
    if (e instanceof BaselineError) throw new Error(e.code + ': ' + e.message);
    throw e;
  }
  if (!gate.ready) throw new Error(gate.message);
}
