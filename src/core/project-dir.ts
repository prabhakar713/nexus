/**
 * A missing path, or a folder NEXUS read nothing from, must not become a CLEAN record (exit 0).
 * assertProjectDir throws NX-E101 (exit 2). assertDetectReadSomething throws NX-E304 (exit 2) when detect
 * read no source file and no configuration file and skipped or errored on none: an empty folder, or a folder
 * of files NEXUS does not read. The message names the path only as the user typed it.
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

/** Throws NX-E304 when a detect report would otherwise be CLEAN because nothing was read. */
export function assertDetectReadSomething(report: { filesScanned: number; configFilesScanned: number; skipped: readonly unknown[]; errors: readonly unknown[] }): void {
  if (report.filesScanned === 0 && report.configFilesScanned === 0 && report.skipped.length === 0 && report.errors.length === 0) {
    throw new NexusRefusal('NX-E304', 'NEXUS found no source files to read');
  }
}
