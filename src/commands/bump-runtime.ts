import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { applyEdits, verifyOutsideRanges, type TextEdit } from '../core/edit.js';
import { listMatching, readSourceFile } from '../core/files.js';
import { assertSafeToWrite } from '../core/git.js';
import { restoreAll, writeAtomic } from '../core/safe-write.js';
import { saveWriteRollback } from '../enterprise/rollback.js';
import { analyseRuntimeText, NOTE_IMAGE, NOTE_NOT_HANDLED, NOTE_PIN, RUNTIME_GLOB, RUNTIME_IGNORE, RUNTIME_TARGET, runtimeFileKind, type RuntimeFileKind } from '../core/runtime-bump.js';
import { K8S_GLOB, k8sNodePins } from '../scanner/index.js';
import { parseYamlBounded } from '../core/yaml-parse.js';

export interface BumpOptions { write: boolean; force?: boolean; check?: boolean; pin?: string }
export interface BumpSite { file: string; kind: RuntimeFileKind; startLine: number; endLine: number; confidence: 'SAFE' | 'REVIEW'; reason: string; action: 'edit' | 'left-unchanged' }
export interface NotHandledSelector { file: string; kind: 'jenkins' | 'gitlab-ci' | 'k8s-helm' | 'compose' | 'package-manager' | 'toolchain' | 'shell-script'; reason: string }
export interface BumpReport {
  dir: string;
  target: number;
  mode: 'dry-run' | 'write';
  filesScanned: number;
  changed: Array<{ file: string; edits: number }>;
  totalEdits: number;
  sites: BumpSite[];
  /** Selectors found in the project that bump-runtime does not edit (never silently skipped). */
  notHandled: NotHandledSelector[];
  /** Fixed explanatory sentences only. No file content. */
  notes: string[];
  skipped: Array<{ file: string; reason: string }>;
  errors: Array<{ file: string; message: string }>;
  check?: { wouldChange: boolean };
  rolledBack?: boolean;
  /** Present after a successful write. Pass this file to `nexus rollback --manifest`. */
  rollbackManifest?: string;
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
async function findNotHandledSelectors(root: string, skipped: BumpReport['skipped']): Promise<NotHandledSelector[]> {
  const out: NotHandledSelector[] = [];
  const seen = new Set<string>();
  const add = (file: string, kind: NotHandledSelector['kind'], reason: string) => {
    const key = `${kind}:${file}`;
    if (!seen.has(key)) { seen.add(key); out.push({ file, kind, reason }); }
  };
  const readText = (rel: string): string | null => {
    const r = readSourceFile(path.join(root, rel));
    if (r.status === 'skipped') { skipped.push({ file: rel, reason: r.reason }); return null; }
    return r.text;
  };
  for (const rel of await listMatching(root, ['**/Jenkinsfile*'], RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text !== null && /\b(?:nodejs|nodeJSInstallationName|NODE_VERSION|node:|nvm use)\b/.test(text)) {
      add(rel, 'jenkins', 'Jenkinsfile Node/tool pins are not edited by bump-runtime');
    }
  }
  for (const rel of await listMatching(root, ['**/.gitlab-ci.yml'], RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text !== null && /\bnode:\d/.test(text)) {
      add(rel, 'gitlab-ci', 'GitLab CI node image pins are not edited by bump-runtime');
    }
  }
  for (const rel of await listMatching(root, K8S_GLOB, RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text !== null && (k8sNodePins(text).length > 0 || /(?:image|baseImage|nodeVersion)\s*:.*\{\{/.test(text))) {
      add(rel, 'k8s-helm', 'Kubernetes or Helm Node pins are not edited by bump-runtime');
    }
  }
  for (const rel of await listMatching(root, ['**/{docker-compose,compose}*.{yml,yaml}'], RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text === null) continue;
    try {
      const doc = parseYamlBounded(text) as { services?: Record<string, { image?: unknown }> } | null;
      if (Object.values(doc?.services ?? {}).some((svc) => typeof svc?.image === 'string' && /(?:^|\/)node:/.test(svc.image))) {
        add(rel, 'compose', 'docker-compose node images are not edited by bump-runtime');
      }
    } catch { /* broken compose YAML is reported by scan */ }
  }
  for (const rel of await listMatching(root, ['**/package.json'], RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text === null) continue;
    try {
      const pkg = JSON.parse(text) as { packageManager?: unknown } | null;
      if (typeof pkg?.packageManager === 'string' && /^(?:pnpm|yarn|npm)@/.test(pkg.packageManager)) {
        add(rel, 'package-manager', 'packageManager pin (pnpm/yarn/npm) is not edited by bump-runtime');
      }
    } catch { /* broken JSON is reported by scan */ }
  }
  for (const rel of await listMatching(root, ['**/*.sh'], RUNTIME_IGNORE)) {
    const text = readText(rel);
    if (text !== null && /\bnvm\s+use\b/.test(text)) {
      add(rel, 'shell-script', 'shell script nvm use pin is not edited by bump-runtime');
    }
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.file.localeCompare(b.file));
}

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
  let rollbackManifest: string | undefined;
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
        if (planned.length > 0) {
          rollbackManifest = saveWriteRollback(root, planned.map((p) => ({ rel: p.rel, before: p.bytes, after: p.afterBytes })));
        }
      } catch (e) {
        const failed = restoreAll(originals);
        rolledBack = true;
        written = [];
        errors.push({ file: current, message: (e instanceof Error ? e.message : String(e)) + (failed.length ? `; COULD NOT RESTORE: ${failed.length} file(s)` : '; every file written in this run was restored') });
      }
    }
  }

  const notHandled = await findNotHandledSelectors(root, skipped);
  if (notHandled.length > 0) notes.add(NOTE_NOT_HANDLED);

  const changed = written.map((p) => ({ file: p.rel, edits: p.edits.length }));
  const wouldChange = planned.reduce((n, p) => n + p.edits.length, 0);
  const report: BumpReport = {
    dir: root, target: RUNTIME_TARGET, mode: opts.write ? 'write' : 'dry-run', filesScanned: files.length,
    changed: opts.write ? changed : planned.map((p) => ({ file: p.rel, edits: p.edits.length })),
    totalEdits: opts.write ? changed.reduce((n, c) => n + c.edits, 0) : wouldChange,
    sites, notHandled, notes: [...notes].sort((a, b) => (a === NOTE_IMAGE ? -1 : b === NOTE_IMAGE ? 1 : a === NOTE_PIN ? -1 : b === NOTE_PIN ? 1 : a.localeCompare(b))),
    skipped, errors,
    ...(rollbackManifest ? { rollbackManifest } : {}),
  };
  if (opts.check) report.check = { wouldChange: wouldChange > 0 };
  if (rolledBack) report.rolledBack = true;
  return report;
}
