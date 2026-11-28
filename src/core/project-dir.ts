/**
 * assertProjectDir (T56 / Q3 of UX design 08 section 12). Today `detect`, `scan`, `report` and `run` on a folder that does not exist
 * report CLEAN with exit 0, so a typo yields a "clean" record. The stricter decision: a missing folder is a refusal (NX-E101, exit 2).
 * This helper is ADDITIVE: no command calls it yet; the integrator adds the call sites (see HANDOFF section 4).
 * Throws NexusRefusal; the message names the path only as the user typed it.
 */
import { statSync } from 'node:fs';
import { NexusRefusal } from './error-catalogue.js';

/** Throws NX-E101 when `dir` does not exist or is not a folder. Returns normally otherwise. */
export function assertProjectDir(dir: string): void {
  let st;
  try { st = statSync(dir); } catch {
    throw new NexusRefusal('NX-E101', `That folder does not exist: ${dir}`);
  }
  if (!st.isDirectory()) throw new NexusRefusal('NX-E101', `That path is not a folder: ${dir}`);
}
