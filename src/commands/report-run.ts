/**
 * `nexus report --run <serviceDir>` (T54, UX design 05 section 1 and 8, 08 section 2.4). Re-renders the one-page report from a finished run:
 * reads `<evidence>/upgrade/summary.json` (the envelope, schema nexus.upgrade/1), VERIFIES `<evidence>/upgrade/manifest.json` first, and writes
 * `service-report.html` and `service-report.md` next to it. A manifest mismatch gives NX-E808 (exit 2) and no page.
 *
 * Evidence folder (first match): `evidence` option (the meaning of `--out` in run mode), NEXUS_EVIDENCE_ROOT/<service folder name>, evidenceRoot of
 * nexus.workspace.json/<name>, the sibling `evidence/<name>` when the parent of the service folder is named `projects`, else the argument itself when it
 * already holds upgrade/summary.json. The evidence folder must be outside the service folder (NX-E106).
 * Manifest rules: every listed file is hashed again; a missing file or a different hash is NX-E808; a path that is absolute or leaves the evidence
 * folder is NX-E808; the derived views service-report.html and service-report.md are never verified (this command rewrites them). When the envelope
 * holds a manifest hash, it must equal the SHA-256 of manifest.json, and every file of envelope.evidence.files must be listed with the same hash.
 * An absent manifest with a null manifest hash (a run that stopped before stage 8) renders with a note on stderr.
 * Pure of commander; never calls process.exit; never prints source, tokens or environment values.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { NexusRefusal } from '../core/error-catalogue.js';
import { isInside } from '../core/inside.js';
import { renderServiceReport, reportViolations } from '../core/service-report.js';
import { envelopeDiagnostics, formatAll } from '../core/format-vscode.js';
import { UpgradeEnvelopeSchema, type UpgradeEnvelope } from '../core/upgrade-schemas.js';
import { assertProjectDir } from '../core/project-dir.js';
import { loadWorkspace, stripBom } from '../core/workspace.js';
import { lastSegment, safeFolderName, toJsonPath } from '../core/winpath.js';

export const MANIFEST_SCHEMA_ID = 'nexus.manifest/1';
/** Derived views: re-rendered by this command, so a manifest listing them is not checked against them. */
export const DERIVED_VIEWS = ['upgrade/service-report.html', 'upgrade/service-report.md', 'upgrade/problems.txt'];

export type ReportRunFormat = 'html' | 'md' | 'json';

export interface ReportRunOptions {
  /** The service folder (the argument of --run). */
  run: string;
  format?: string;
  /** Evidence folder override (`--out` in run mode). */
  out?: string;
  env?: Record<string, string | undefined>;
  platform?: string;
}

export const sha256Hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

function readJson(file: string, what: string): unknown {
  let text: string;
  try { text = stripBom(readFileSync(file, 'utf8')); } catch { throw new NexusRefusal('NX-E805', `${what} cannot be read.`); }
  try { return JSON.parse(text); } catch { throw new NexusRefusal('NX-E806', `${what} is not valid JSON.`, 'Restore the evidence folder from backup.'); }
}

/** Where the evidence of this service lives, or throws NX-E107 when nothing says. */
export function resolveRunEvidence(serviceDir: string, opts: { out?: string; env?: Record<string, string | undefined> }): string {
  const env = opts.env ?? process.env;
  const service = path.resolve(serviceDir);
  const name = safeFolderName(lastSegment(service));
  if (opts.out) return path.resolve(opts.out);
  if (env.NEXUS_EVIDENCE_ROOT) return path.join(path.resolve(env.NEXUS_EVIDENCE_ROOT), name);
  const ws = loadWorkspace(service);
  if (ws?.workspace.evidenceRoot) return path.join(path.resolve(ws.workspace.evidenceRoot), name);
  const parent = path.dirname(service);
  if (path.basename(parent) === 'projects') return path.join(path.dirname(parent), 'evidence', name);
  if (existsSync(path.join(service, 'upgrade', 'summary.json'))) return service;
  throw new NexusRefusal('NX-E107', 'NEXUS cannot tell where the evidence of this service is kept.');
}

export interface ManifestCheck { status: 'verified' | 'absent'; files: number }

/** Verify manifest.json against the files on disk and against the envelope. Throws NexusRefusal NX-E808 on any difference. */
export function verifyManifest(evidenceDir: string, env: UpgradeEnvelope): ManifestCheck {
  const upgradeDir = path.join(evidenceDir, 'upgrade');
  const manifestFile = path.join(upgradeDir, 'manifest.json');
  const bad = (detail: string): never => { throw new NexusRefusal('NX-E808', detail); };
  if (!existsSync(manifestFile)) {
    if (env.evidence.manifestSha256 !== null) bad('upgrade/manifest.json is missing, but the run recorded a manifest hash.');
    return { status: 'absent', files: 0 };
  }
  const raw = readFileSync(manifestFile);
  if (env.evidence.manifestSha256 !== null && sha256Hex(raw) !== env.evidence.manifestSha256) bad('upgrade/manifest.json does not match the manifest hash of the run.');
  let doc: unknown;
  try { doc = JSON.parse(stripBom(raw.toString('utf8'))); } catch { return bad('upgrade/manifest.json is not valid JSON.'); }
  const d = doc as { schema?: unknown; files?: unknown };
  if (!d || d.schema !== MANIFEST_SCHEMA_ID || !Array.isArray(d.files)) return bad('upgrade/manifest.json is not a NEXUS manifest.');
  const listed = new Map<string, string>();
  for (const f of d.files as Array<{ path?: unknown; sha256?: unknown }>) {
    if (typeof f?.path !== 'string' || typeof f?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return bad('upgrade/manifest.json has a malformed entry.');
    if (f.path.includes('\\') || path.isAbsolute(f.path) || /^[a-zA-Z]:/.test(f.path) || f.path.split('/').includes('..')) return bad('upgrade/manifest.json names a path outside the evidence folder.');
    listed.set(f.path, f.sha256);
  }
  let checked = 0;
  for (const [rel, sha] of listed) {
    if (DERIVED_VIEWS.includes(rel)) continue;
    const abs = path.join(evidenceDir, ...rel.split('/'));
    if (!isInside(evidenceDir, abs)) return bad('upgrade/manifest.json names a path outside the evidence folder.');
    let bytes: Buffer;
    try { bytes = readFileSync(abs); } catch { return bad(`an evidence file listed in the manifest is missing: ${rel}`); }
    if (sha256Hex(bytes) !== sha) return bad(`an evidence file changed after the manifest was made: ${rel}`);
    checked++;
  }
  for (const f of env.evidence.files) {
    if (DERIVED_VIEWS.includes(f.path)) continue;
    if (listed.get(f.path) !== f.sha256) return bad(`the envelope lists a file the manifest does not confirm: ${f.path}`);
  }
  return { status: 'verified', files: checked };
}

/** Write a new or existing regular file atomically (temp file, rename). Refuses a symbolic link. LF and no BOM are the caller's text. */
function writeText(abs: string, text: string): void {
  if (existsSync(abs) && lstatSync(abs).isSymbolicLink()) throw new NexusRefusal('NX-E601', 'a report file is a symbolic link');
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.nexus-${process.pid}.tmp`);
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, abs);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new NexusRefusal('NX-E804', `cannot write ${path.basename(abs)}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
  }
}

export function loadEnvelope(evidenceDir: string): UpgradeEnvelope {
  const file = path.join(evidenceDir, 'upgrade', 'summary.json');
  if (!existsSync(file) || !statSync(file).isFile()) throw new NexusRefusal('NX-E805', 'No upgrade/summary.json was found in the evidence folder.', 'Run nexus upgrade first, or point --out at the evidence folder of the run.');
  const parsed = UpgradeEnvelopeSchema.safeParse(readJson(file, 'upgrade/summary.json'));
  if (!parsed.success) throw new NexusRefusal('NX-E806', 'upgrade/summary.json is not a NEXUS upgrade envelope (nexus.upgrade/1).', 'Run nexus upgrade again, or restore the evidence folder from backup.');
  return parsed.data;
}

/** The handler for `report --run`. */
export function runReportRun(opts: ReportRunOptions): CommandResult {
  const format = opts.format ?? 'html';
  if (format !== 'html' && format !== 'md' && format !== 'json') return { exitCode: 2, stderr: new NexusRefusal('NX-E110', '--format must be html, md or json for report --run').message.split('\n') };
  try {
    assertProjectDir(opts.run);
    const service = path.resolve(opts.run);
    const evidence = resolveRunEvidence(service, { out: opts.out, env: opts.env });
    if (evidence !== service && isInside(service, evidence)) throw new NexusRefusal('NX-E106', 'Refusing to write evidence inside the project. Choose a directory outside the source tree.');
    if (evidence === service && existsSync(path.join(service, 'package.json'))) throw new NexusRefusal('NX-E106', 'The evidence folder is the project itself. Choose a directory outside the source tree.');
    if (!existsSync(evidence) || !statSync(evidence).isDirectory()) throw new NexusRefusal('NX-E805', 'The evidence folder does not exist.');
    const envelope = loadEnvelope(evidence);
    const manifest = verifyManifest(evidence, envelope);
    const stderr: string[] = [];
    if (manifest.status === 'absent') stderr.push('the run has no manifest (it stopped before the evidence stage), so the evidence could not be verified');
    if (format === 'json') return { exitCode: 0, stdout: envelope, ...(stderr.length ? { stderr } : {}) };
    const rendered = renderServiceReport(envelope, { platform: opts.platform ?? process.platform, hideUser: (opts.env ?? process.env).NEXUS_REPORT_HIDE_USER === '1' });
    const violations = reportViolations(rendered);
    if (violations.length > 0) throw new NexusRefusal('NX-E900', `The rendered report broke a safety rule (${violations.join(', ')}). Nothing was written.`);
    const dir = path.join(evidence, 'upgrade');
    mkdirSync(dir, { recursive: true });
    writeText(path.join(dir, 'service-report.html'), rendered.html);
    writeText(path.join(dir, 'service-report.md'), rendered.md);
    const problems = formatAll(envelopeDiagnostics(envelope), { projectDir: envelope.service.dir }).lines.join('\n');
    writeText(path.join(dir, 'problems.txt'), problems.length ? problems + '\n' : '');
    return {
      exitCode: 0,
      stdout: {
        schema: 'nexus.report-run/1',
        verdict: envelope.verdict ?? 'RED',
        manifest: manifest.status,
        manifestFilesVerified: manifest.files,
        written: [toJsonPath(path.join(dir, 'service-report.html')), toJsonPath(path.join(dir, 'service-report.md')), toJsonPath(path.join(dir, 'problems.txt'))],
      },
      ...(stderr.length ? { stderr } : {}),
    };
  } catch (e) {
    if (e instanceof NexusRefusal) return { exitCode: 2, stderr: e.message.split('\n') };
    throw e;
  }
}

/**
 * For the integrator (08 section 2.4): once `report` makes --from, --to and --out plain options (so `--run` can omit them), this checks them by
 * hand in the order commander checks them (the three options in declaration order, then the argument) and returns the exact commander text, so
 * stderr and exit 2 stay as they are today. Returns null when nothing is missing. Throw `new Error(text)`: the CLI prints `nexus: <text>`.
 */
export function legacyReportMissing(projectDir: string | undefined, opts: { from?: string; to?: string; out?: string }): string | null {
  if (opts.from === undefined) return "error: required option '--from <major>' not specified";
  if (opts.to === undefined) return "error: required option '--to <major>' not specified";
  if (opts.out === undefined) return "error: required option '--out <dir>' not specified";
  if (projectDir === undefined) return "error: missing required argument 'projectDir'";
  return null;
}
