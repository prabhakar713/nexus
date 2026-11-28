/**
 * `--format vscode`: one Problems-panel diagnostic per line (T53 part b, UX design 04 section 3). Pure functions: no file system, no clock,
 * no process access. The caller prints `lines` on stdout (nothing else) and `warnings` on stderr; exit codes are never changed by the format.
 *
 *   <absolute file path>:<line>:<column>: <severity> <code> <message>
 *
 * Rules: the file is absolute with the native separators of the platform (the drive letter upper-case); a diagnostic with no file goes against
 * `package.json` line 1 column 1 of the project; the column is always 1 (NEXUS knows lines only); the message is one line of at most 200 ASCII
 * characters and holds no source text (it is the fixed rule text or a catalogue title); it ends with `Run: nexus explain <code>` only when it is
 * shorter than 150 characters. A file name that contains text which would split the line wrongly (`:12:3: `) is skipped and reported as NX-W310.
 */
import path from 'node:path';
import type { Severity } from '../detect/rules.js';
import { ALL_RULES } from '../detect/rules.js';
import { entryFor, unprovenCodeOf, unprovenFor } from './error-catalogue.js';
import { asciiFold } from './text-util.js';
import { upperDrive } from './winpath.js';

/** The problem-matcher regexp of 04 section 3 (this is the JS form; the tasks.json form doubles the backslashes). */
export const VSCODE_LINE_REGEXP = /^(.+?):(\d+):(\d+): (error|warning|info) (NX-[A-Z]\d{3}) (.*)$/;
/** The same pattern as a string for tasks.json (JSON-escaped once by JSON.stringify). */
export const VSCODE_REGEXP_SOURCE = '^(.+?):(\\d+):(\\d+): (error|warning|info) (NX-[A-Z]\\d{3}) (.*)$';

export type VscodeSeverity = 'error' | 'warning' | 'info';
export type Confidence = 'SAFE' | 'REVIEW' | 'UNPROVEN';

export const MAX_MESSAGE = 200;
export const HINT_BELOW = 150;

/** Finding severity to Problems severity: must-fix error, requires-testing warning, verify and recommended info. */
export function severityOfFinding(s: Severity): VscodeSeverity {
  return s === 'must-fix' ? 'error' : s === 'requires-testing' ? 'warning' : 'info';
}

/** A REVIEW or UNPROVEN site is always a warning: a person must look, NEXUS does not claim it is wrong (04 section 3, decision recorded in HANDOFF). */
export function severityOfSite(s: Severity, confidence: Confidence): VscodeSeverity {
  return confidence === 'SAFE' ? severityOfFinding(s) : 'warning';
}

export interface Diagnostic {
  /** Path relative to the project (any separator), or undefined for a project-level problem. */
  file?: string;
  line?: number;
  severity: VscodeSeverity;
  code: string;
  message: string;
}

export interface VscodeOptions {
  /** Absolute project folder (as the report prints it). A relative one is resolved by `pathApi`. */
  projectDir: string;
  /** `path` for the host, `path.win32` or `path.posix` in tests. */
  pathApi?: path.PlatformPath;
}

export interface VscodeOutput {
  /** Diagnostic lines, no trailing newline on any. */
  lines: string[];
  /** Plain lines for stderr (NX-W310 for a skipped diagnostic). */
  warnings: string[];
}

/** One-line, ASCII, capped message. The hint is added only when the message is under HINT_BELOW characters. */
export function tidyMessage(text: string, code: string): string {
  let m = asciiFold(text).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (m.length === 0) m = 'see nexus explain ' + code;
  if (m.length < HINT_BELOW) m = `${m} Run: nexus explain ${code}`;
  return m.length > MAX_MESSAGE ? m.slice(0, MAX_MESSAGE - 3) + '...' : m;
}

/** The first sentence of a rule message (rule text is a fixed table, never source). */
export function firstSentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^(.*?[.!?])(\s|$)/.exec(t);
  return m ? m[1] : t;
}

const SPLITS_LINE = /:\d+:\d+: /;

/** Format one diagnostic. Returns the line, or null when the file name would split it wrongly (the caller reports NX-W310). */
export function formatDiagnostic(d: Diagnostic, opts: VscodeOptions): string | null {
  const api = opts.pathApi ?? path;
  const root = api.resolve(opts.projectDir);
  const abs = d.file === undefined ? api.join(root, 'package.json') : api.resolve(root, d.file.split(/[\\/]/).join(api.sep));
  const file = upperDrive(abs);
  if (SPLITS_LINE.test(file) || /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/.test(file) || file.includes('<')) return null;
  const line = d.file === undefined ? 1 : Math.max(1, Math.trunc(d.line ?? 1));
  return `${file}:${line}:1: ${d.severity} ${d.code} ${tidyMessage(d.message, d.code)}`;
}

/** Format many; skipped ones become NX-W310 warnings. Order: file, line, code (stable), so the output is deterministic. */
export function formatAll(diags: Diagnostic[], opts: VscodeOptions): VscodeOutput {
  const sorted = diags.map((d, i) => ({ d, i })).sort((a, b) => (a.d.file ?? '').localeCompare(b.d.file ?? '') || (a.d.line ?? 0) - (b.d.line ?? 0) || a.d.code.localeCompare(b.d.code) || a.i - b.i);
  const lines: string[] = [];
  const warnings: string[] = [];
  for (const { d } of sorted) {
    const l = formatDiagnostic(d, opts);
    if (l === null) warnings.push(`NX-W310: a diagnostic for ${d.code} was skipped because its file name would split a Problems line. Next: ${entryFor('NX-W310')!.fix}`);
    else lines.push(l);
  }
  return { lines, warnings };
}

const ruleText = (id: string): string => {
  const r = ALL_RULES.find((x) => x.id === id);
  return r ? firstSentence(r.message) : `Detect rule ${id}`;
};

/** The shape of a detect report this module needs (the DetectReport of src/detect/index.ts satisfies it). */
export interface DetectLike {
  findings: Array<{ file: string; line: number; ruleId: string; severity: Severity; confidence: Confidence; message?: string }>;
  unproven?: Array<{ file: string; line: number; reason: string }>;
  skipped?: Array<{ file: string; reason: string }>;
  errors?: Array<{ file: string; message?: string }>;
}

/** Diagnostics of a detect report: findings, UNPROVEN sites (NX-U), skipped files (NX-U010..012) and per-file errors (NX-E608, title only). */
export function detectDiagnostics(report: DetectLike): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const f of report.findings) {
    out.push({ file: f.file, line: f.line, severity: severityOfSite(f.severity, f.confidence), code: f.ruleId, message: firstSentence(f.message && f.message.length > 0 ? f.message : ruleText(f.ruleId)) });
  }
  for (const u of report.unproven ?? []) {
    const code = unprovenCodeOf(u.reason);
    const en = code ? unprovenFor(code) : undefined;
    if (code && en) out.push({ file: u.file, line: u.line, severity: 'warning', code, message: `${en.title}: NEXUS cannot tell what this line does, so it neither changes nor clears it.` });
  }
  for (const s of report.skipped ?? []) {
    const code = unprovenCodeOf(s.reason);
    const en = code ? unprovenFor(code) : undefined;
    if (code && en) out.push({ file: s.file, severity: 'warning', code, message: en.title });
  }
  for (const e of report.errors ?? []) out.push({ file: e.file, severity: 'error', code: 'NX-E608', message: entryFor('NX-E608')!.title });
  return out;
}

/** `nexus detect --format vscode`. */
export function detectToVscode(report: DetectLike, opts: VscodeOptions): VscodeOutput {
  return formatAll(detectDiagnostics(report), opts);
}

/** The register of a finished report (report.json `register[]`): `location` is `file:line`. */
export interface RegisterLike { ruleId: string; severity: Severity; confidence: Confidence; location: string }

export function registerDiagnostics(register: RegisterLike[]): Diagnostic[] {
  return register.map((r) => {
    const i = r.location.lastIndexOf(':');
    const num = i > 0 ? Number(r.location.slice(i + 1)) : NaN;
    const file = Number.isInteger(num) ? r.location.slice(0, i) : r.location;
    return { file, line: Number.isInteger(num) ? num : 1, severity: severityOfSite(r.severity, r.confidence), code: r.ruleId, message: ruleText(r.ruleId) };
  });
}

/** `nexus report --format vscode`: the same lines from the register of a finished report. */
export function registerToVscode(register: RegisterLike[], opts: VscodeOptions, extra?: DetectLike): VscodeOutput {
  const diags = registerDiagnostics(register);
  if (extra) diags.push(...detectDiagnostics({ findings: [], unproven: extra.unproven, skipped: extra.skipped, errors: extra.errors }));
  return formatAll(diags, opts);
}

/** `nexus report --format vscode` from a full MigrationReport (detect plus register): the detect part already has every site, so it is used alone. */
export function reportToVscode(report: { detect: DetectLike }, opts: VscodeOptions): VscodeOutput {
  return detectToVscode(report.detect, opts);
}

/** An open item or error of an upgrade envelope as a diagnostic (a refusal or a red gate lands on package.json line 1 so it shows in Problems). */
export function envelopeDiagnostics(env: {
  errors: Array<{ code: string; title: string; file: string | null; line: number | null }>;
  openItems: Array<{ kind: string; code: string | null; severity: Severity | null; confidence: 'SAFE' | 'REVIEW' | 'UNPROVEN' | null; file: string; line: number | null; note: string }>;
}): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const e of env.errors) out.push({ ...(e.file ? { file: e.file, line: e.line ?? 1 } : {}), severity: 'error', code: e.code, message: e.title });
  for (const o of env.openItems) {
    if (!o.code) continue;
    const weak = o.kind === 'CERT';
    const severity: VscodeSeverity = o.code === 'NX-E405' || o.code === 'NX-E408' ? 'error' : weak || o.kind === 'REVIEW' || o.kind === 'UNPROVEN' ? 'warning' : o.severity ? severityOfSite(o.severity, o.confidence ?? 'SAFE') : 'warning';
    const noFile = o.file === '' || o.kind === 'DEPENDENCY' || o.kind === 'RUNTIME';
    out.push({ ...(noFile ? {} : { file: o.file, line: o.line ?? 1 }), severity, code: o.code, message: o.note });
  }
  return out;
}
