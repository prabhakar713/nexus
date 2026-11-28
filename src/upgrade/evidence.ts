/**
 * Evidence folder of `nexus upgrade` (T51, UX design 01 section 3 and 08 section 3). Everything `upgrade` writes goes here, through the
 * EvidenceFs port, and the folder is ALWAYS outside the project. Evidence holds file names, line numbers, counts and hashes: `scrub` removes
 * every URL from the JSON before it is written, so no registry address can end up in an evidence file.
 */
import path from 'node:path';
import { isInside } from '../core/inside.js';
import { UpgradeRefusal } from './messages.js';
import type { EvidenceFs, UpgradePorts } from './ports.js';

export const toPosix = (p: string): string => p.replace(/\\/g, '/');

/** Show a path in the form of the machine that prints it (backslashes on Windows). */
export function nativePath(p: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? p.replace(/\//g, '\\') : p;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** The evidence folder is named after the project FOLDER (not package.json "name", which can hold a slash). Windows-safe. */
export function sanitizeName(name: string): string {
  let n = name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  if (n === '') n = 'service';
  if (RESERVED.test(n.split('.')[0]!)) n += '_';
  return n.slice(0, 64);
}

/**
 * Evidence folder rule (first match wins): --out; NEXUS_EVIDENCE_ROOT/<service>; evidenceRoot of nexus.workspace.json/<service>;
 * the sibling `evidence` folder when the project's parent is named `projects`; otherwise NX-E107.
 */
export function resolveEvidenceDir(o: { out?: string }, ports: Pick<UpgradePorts, 'env' | 'workspace'>, projectDir: string): string {
  const name = sanitizeName(path.basename(projectDir));
  let dir: string | null = null;
  if (o.out !== undefined && o.out !== '') dir = path.resolve(o.out);
  else if ((ports.env.NEXUS_EVIDENCE_ROOT ?? '') !== '') dir = path.resolve(ports.env.NEXUS_EVIDENCE_ROOT!, name);
  else {
    const ws = ports.workspace.load(projectDir);
    if (ws.evidenceRoot) dir = path.resolve(ws.evidenceRoot, name);
    else if (path.basename(path.dirname(projectDir)).toLowerCase() === 'projects') dir = path.join(path.dirname(path.dirname(projectDir)), 'evidence', name);
  }
  if (dir === null) throw new UpgradeRefusal('NX-E107');
  if (isInside(projectDir, dir)) throw new UpgradeRefusal('NX-E106');
  return dir;
}

/** Replace every string that holds a URL. Applied to all evidence JSON. */
export function scrub<T>(value: T): T {
  if (typeof value === 'string') return (/[a-z][a-z0-9+.-]*:\/\//i.test(value) ? '[url removed]' : value) as T;
  if (Array.isArray(value)) return value.map((v) => scrub(v)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrub(v)])) as T;
  }
  return value;
}

export const EXCLUDED_FROM_MANIFEST = new Set(['upgrade/state.json', 'upgrade/manifest.json', 'upgrade/summary.json', 'upgrade/service-report.html', 'upgrade/service-report.md', 'upgrade/problems.txt', 'upgrade/run.lock']);

export type ArtifactKind = 'json' | 'log' | 'plan' | 'report' | 'csv' | 'sbom';

export class Evidence {
  /** Project-relative-style (posix) paths of files that belong to the evidence, with their kind. */
  private readonly tracked = new Map<string, ArtifactKind>();

  constructor(private readonly fs: EvidenceFs, readonly root: string) {}

  abs(rel: string): string { return path.join(this.root, ...rel.split('/')); }

  /** Posix path relative to the evidence folder, or null when the file is outside it. */
  rel(abs: string): string | null {
    const r = path.relative(this.root, abs);
    return r.startsWith('..') || path.isAbsolute(r) ? null : toPosix(r);
  }

  /** On resume: the files the saved run already had are part of the evidence again. */
  seed(artifacts: Array<{ path: string; kind: ArtifactKind }>): void {
    for (const a of artifacts) if (!a.path.includes('..')) this.tracked.set(a.path, a.kind);
  }

  ensure(): void {
    try { this.fs.mkdirp(this.abs('upgrade')); } catch { throw new UpgradeRefusal('NX-E804'); }
  }

  /** Write a file inside the evidence folder. The path must stay inside it. */
  writeText(rel: string, text: string, kind: ArtifactKind = 'json'): string {
    if (rel.includes('..')) throw new Error('evidence path escapes the evidence folder');
    const file = this.abs(rel);
    try {
      this.fs.mkdirp(path.dirname(file));
      this.fs.writeText(file, text);
    } catch (e) {
      if (e instanceof UpgradeRefusal) throw e;
      throw new UpgradeRefusal('NX-E804');
    }
    this.tracked.set(rel, kind);
    return file;
  }

  writeJson(rel: string, value: unknown, kind: ArtifactKind = 'json'): string {
    return this.writeText(rel, JSON.stringify(scrub(value), null, 2) + '\n', kind);
  }

  readText(rel: string): string | null { return this.fs.readText(this.abs(rel)); }

  /** Register a file a library function wrote into the evidence folder (a plan file, a test log). */
  track(abs: string, kind: ArtifactKind): void {
    const rel = this.rel(abs);
    if (rel !== null && this.fs.exists(abs)) this.tracked.set(rel, kind);
  }

  files(): Array<{ path: string; kind: ArtifactKind; sha256: string }> {
    const out: Array<{ path: string; kind: ArtifactKind; sha256: string }> = [];
    for (const [rel, kind] of [...this.tracked.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (EXCLUDED_FROM_MANIFEST.has(rel)) continue;
      const sha = this.fs.sha256(this.abs(rel));
      if (sha !== null) out.push({ path: rel, kind, sha256: sha });
    }
    return out;
  }

  /** Append one row to commands.csv (ops-kit header, CRLF, formula guard). The file is rewritten atomically. */
  appendCommand(row: { utc: string; workingDir: string; command: string; exitCode: number | null; logFile: string; notes: string }): void {
    const header = 'utc_time,working_dir,command,exit_code,log_file,run_by,notes';
    const cell = (v: string | number | null): string => {
      let t = v === null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
      return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const line = [row.utc, toPosix(row.workingDir), row.command, row.exitCode, row.logFile, 'nexus-upgrade', row.notes].map(cell).join(',');
    const prev = this.readText('commands.csv');
    const body = prev === null || prev === '' ? header + '\r\n' : prev;
    this.writeText('commands.csv', body + line + '\r\n', 'csv');
  }
}
