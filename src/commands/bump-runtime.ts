import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { applyEdits, verifyOutsideRanges, type TextEdit } from '../core/edit.js';
import { listMatching, readSourceFile } from '../core/files.js';
import { assertSafeToWrite } from '../core/git.js';
import { restoreAll, writeAtomic } from '../core/safe-write.js';
import { analyseRuntimeText, NOTE_IMAGE, NOTE_PIN, RUNTIME_GLOB, RUNTIME_IGNORE, RUNTIME_TARGET, runtimeFileKind, type RuntimeFileKind } from '../core/runtime-bump.js';

export interface BumpOptions { write: boolean; force?: boolean; check?: boolean; pin?: string }
export interface BumpSite { file: string; kind: RuntimeFileKind; startLine: number; endLine: number; confidence: 'SAFE' | 'REVIEW'; reason: string; action: 'edit' | 'left-unchanged' }
export interface BumpReport {
  dir: string;
  target: number;
  mode: 'dry-run' | 'write';
  filesScanned: number;
  changed: Array<{ file: string; edits: number }>;
  totalEdits: number;
  sites: BumpSite[];
  /** Fixed explanatory sentences only. No file content. */
  notes: string[];
  skipped: Array<{ file: string; reason: string }>;
  errors: Array<{ file: string; message: string }>;
  check?: { wouldChange: boolean };
  rolledBack?: boolean;
}

interface Planned { rel: string; abs: string; bytes: Buffer; bom: boolean; before: string; after: string; edits: TextEdit[]; afterBytes: Buffer }

/** The edited text must still be a valid file of its kind. Dockerfile and version files have no syntax to check. */
function stillValid(kind: RuntimeFileKind | null, after: string): string | null {
  if (kind === 'package-json') { try { JSON.parse(after); } catch { return 'the edited package.json is not valid JSON'; } }
  if (kind === 'workflow' && parseDocument(after).errors.length > 0) return 'the edited workflow is not valid YAML';
  return null;
}

/**
 * Opt-in config recipe: move Node versions declared in Dockerfile, .nvmrc, .node-version, .tool-versions, package.json engines.node
 * and GitHub Actions setup-node to 24. Dry run by default. Same guards as "nexus run --write": a clean git tree, symbolic links refused,
 * every edit verified byte-for-byte outside its range, atomic writes with rollback. Never commits, never pushes, never contacts a network.
 */
export async function bumpRuntime(dir: string, opts: BumpOptions): Promise<BumpReport> {
  const root = path.resolve(dir);
  if (opts.check && opts.write) throw new Error('Refusing: --check is a dry run and cannot be combined with --write');
  if (opts.pin !== undefined && !(/^\d+\.\d+\.\d+$/.test(opts.pin) && Number(opts.pin.split('.')[0]) === RUNTIME_TARGET)) {
    throw new Error(`--pin must be an exact ${RUNTIME_TARGET}.x.y version such as ${RUNTIME_TARGET}.0.0`);
  }
  if (opts.write) assertSafeToWrite(root, opts.force === true);

  const files = await listMatching(root, RUNTIME_GLOB, RUNTIME_IGNORE);
  const sites: BumpSite[] = [];
  const notes = new Set<string>();
  const skipped: BumpReport['skipped'] = [];
  const errors: BumpReport['errors'] = [];
  const planned: Planned[] = [];

  for (const rel of files) {
    const abs = path.join(root, rel);
    try {
      const read = readSourceFile(abs);
      if (read.status === 'skipped') { skipped.push({ file: rel, reason: read.reason }); continue; }
      const analysis = analyseRuntimeText(rel, read.text, { pin: opts.pin });
      for (const n of analysis.notes) notes.add(n);
      const edits = analysis.sites.flatMap((s) => s.edits);
      for (const s of analysis.sites) {
        sites.push({ file: rel, kind: s.kind, startLine: s.startLine, endLine: s.endLine, confidence: s.confidence, reason: s.reason, action: s.confidence === 'SAFE' ? 'edit' : 'left-unchanged' });
      }
      if (edits.length === 0) continue;
      const after = applyEdits(read.text, edits);
      const bad = verifyOutsideRanges(read.text, after, edits) ?? stillValid(runtimeFileKind(rel), after);
      if (bad) { errors.push({ file: rel, message: `post-edit verification failed: ${bad}` }); continue; }
      planned.push({ rel, abs, bytes: read.bytes, bom: read.bom, before: read.text, after, edits, afterBytes: Buffer.from((read.bom ? '\uFEFF' : '') + after, 'utf8') });
    } catch (e) {
      errors.push({ file: rel, message: e instanceof Error ? e.message : String(e) });
    }
  }

  let rolledBack = false;
  let written = planned;
  if (opts.write) {
    if (errors.length > 0) written = []; // an error anywhere means nothing is written
    else {
      const originals = new Map<string, Buffer>();
      let current = '';
      try {
        for (const p of planned) {
          current = p.rel;
          if (!readFileSync(p.abs).equals(p.bytes)) throw new Error('the file changed after it was analysed');
          if (lstatSync(p.abs).isSymbolicLink()) throw new Error('refusing to write through a symbolic link');
          originals.set(p.abs, p.bytes);
          writeAtomic(p.abs, p.afterBytes);
          if (!readFileSync(p.abs).equals(p.afterBytes)) throw new Error('post-write verification failed: the bytes on disk are not the planned bytes');
        }
      } catch (e) {
        const failed = restoreAll(originals);
        rolledBack = true;
        written = [];
        errors.push({ file: current, message: (e instanceof Error ? e.message : String(e)) + (failed.length ? `; COULD NOT RESTORE: ${failed.length} file(s)` : '; every file written in this run was restored') });
      }
    }
  }

  const changed = written.map((p) => ({ file: p.rel, edits: p.edits.length }));
  const wouldChange = planned.reduce((n, p) => n + p.edits.length, 0);
  const report: BumpReport = {
    dir: root, target: RUNTIME_TARGET, mode: opts.write ? 'write' : 'dry-run', filesScanned: files.length,
    changed: opts.write ? changed : planned.map((p) => ({ file: p.rel, edits: p.edits.length })),
    totalEdits: opts.write ? changed.reduce((n, c) => n + c.edits, 0) : wouldChange,
    sites, notes: [...notes].sort((a, b) => (a === NOTE_IMAGE ? -1 : b === NOTE_IMAGE ? 1 : a === NOTE_PIN ? -1 : 1)),
    skipped, errors,
  };
  if (opts.check) report.check = { wouldChange: wouldChange > 0 };
  if (rolledBack) report.rolledBack = true;
  return report;
}
