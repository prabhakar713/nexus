import { ts, type Node } from 'ts-morph';
import type { Confidence } from './confidence.js';

/**
 * Range-bounded edits (T19). Offsets are UTF-16 code-unit offsets into the file text WITHOUT a byte-order mark.
 * This module is pure: it never touches the file system, so recipes may import it (see test/sandbox.test.ts).
 */
export interface TextEdit { start: number; end: number; text: string }

/**
 * A REVIEW proposal (T37, framework extension E4): "here is the exact change, a human decides". It is NEVER applied by `nexus run`.
 * `nexus suggest --accept <site-id>` applies exactly one proposal after the same gates as `run --write`.
 * `edits` are range-bounded edits inside the file of the site (empty for advice only, for example a command to run);
 * `note` is a fixed explanatory sentence (never source text); `adds` are new files (applied only when the target does not exist; never overwritten).
 */
export interface Proposal {
  edits: TextEdit[];
  note: string;
  adds?: Array<{ file: string; text: string }>;
}

/** One place a recipe looked at. Only SAFE sites carry edits; REVIEW and UNPROVEN sites are reported and left unchanged. */
export interface Site {
  confidence: Confidence;
  /** Short machine reason, never source text. Example: "namespace-import", "named-import", "destructured-require". */
  reason: string;
  /** 1-based, inclusive, in the ORIGINAL text. */
  startLine: number;
  endLine: number;
  /** Empty unless confidence is SAFE. */
  edits: TextEdit[];
  /** True for a follow-up such as removing an import that became unused. Cleanups are not counted as edits in reports. */
  cleanup?: boolean;
  /**
   * T37: a REVIEW site may carry a proposal. The site itself still has `edits: []`, so a runner can never write it.
   * Only `nexus suggest` reads this field.
   */
  proposal?: Proposal;
}

export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

/** 1-based line of an offset. Offsets at the very end map to the last line. */
export function lineOfOffset(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

/** Builds sites with line numbers computed from the original text. */
export class SiteBuilder {
  private readonly starts: number[];
  readonly sites: Site[] = [];
  constructor(readonly text: string) { this.starts = lineStarts(text); }

  private lines(start: number, end: number): { startLine: number; endLine: number } {
    return { startLine: lineOfOffset(this.starts, start), endLine: lineOfOffset(this.starts, Math.max(start, end - 1)) };
  }

  /** A site that will be rewritten. The reported lines are the span of its edits unless `range` is given. */
  safe(reason: string, edits: TextEdit[], opts: { cleanup?: boolean } = {}): Site {
    const lo = Math.min(...edits.map((e) => e.start));
    const hi = Math.max(...edits.map((e) => e.end));
    const site: Site = { confidence: 'SAFE', reason, ...this.lines(lo, hi), edits, ...(opts.cleanup ? { cleanup: true } : {}) };
    this.sites.push(site);
    return site;
  }

  /** A site that is reported and left unchanged. `node` locates it. */
  left(confidence: 'REVIEW' | 'UNPROVEN', reason: string, node: Node): Site {
    const site: Site = { confidence, reason, ...this.lines(node.getStart(), node.getEnd()), edits: [] };
    this.sites.push(site);
    return site;
  }

  /**
   * T37: a REVIEW or UNPROVEN site located by offsets (config files have no syntax tree), optionally with a proposal.
   * The site never carries edits: the proposal's edits are applied only by `nexus suggest --accept`.
   */
  leftAt(confidence: 'REVIEW' | 'UNPROVEN', reason: string, start: number, end: number, proposal?: Proposal): Site {
    const site: Site = { confidence, reason, ...this.lines(start, end), edits: [], ...(proposal ? { proposal } : {}) };
    this.sites.push(site);
    return site;
  }
}

export function editsOverlap(a: TextEdit, b: TextEdit): boolean {
  if (a.start === a.end && b.start === b.end) return a.start === b.start;
  return a.start < b.end && b.start < a.end;
}

/** Apply non-overlapping edits. Throws on overlap so a bad recipe can never produce garbled text. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = '';
  let pos = 0;
  for (const e of sorted) {
    if (e.start < pos) throw new Error('edit ranges overlap');
    if (e.start > e.end || e.end > text.length || e.start < 0) throw new Error('edit range is outside the file');
    out += text.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + text.slice(pos);
}

/**
 * T19(a): prove that every byte outside the edited ranges is identical.
 * Returns an error message, or null when `after` is exactly `before` with only the listed ranges replaced.
 * It does not call applyEdits: it walks both texts independently, so a recipe that changed other bytes is caught.
 */
export function verifyOutsideRanges(before: string, after: string, edits: TextEdit[]): string | null {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let pos = 0;
  let apos = 0;
  for (const e of sorted) {
    const outside = before.slice(pos, e.start);
    if (after.slice(apos, apos + outside.length) !== outside) return 'bytes outside the edited ranges changed';
    apos += outside.length;
    if (after.slice(apos, apos + e.text.length) !== e.text) return 'edited range does not hold the planned text';
    apos += e.text.length;
    pos = e.end;
  }
  const tail = before.slice(pos);
  if (after.length - apos !== tail.length || after.slice(apos) !== tail) return 'bytes outside the edited ranges changed';
  return null;
}

/** Syntactic diagnostics only (no type check). Used to prove an edit did not break parsing (T19 b). */
export function syntaxDiagnostics(file: string, text: string): string[] {
  const r = ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions: { allowJs: true, noResolve: true, isolatedModules: true } });
  return (r.diagnostics ?? []).map((d) => String(d.code));
}

/** A rewrite must not add syntax diagnostics. Returns an error message or null. */
export function verifyReparse(file: string, before: string, after: string): string | null {
  const b = syntaxDiagnostics(file, before);
  const a = syntaxDiagnostics(file, after);
  return a.length > b.length ? `the rewritten file has ${a.length - b.length} new syntax diagnostic(s)` : null;
}

/**
 * T37: the text of each changed region AFTER the edits, widened to whole lines (the lines that contain the replaced or inserted text).
 * Regions whose line ranges overlap or touch (adjacent lines) are merged; regions separated by an unchanged line stay separate. Pure. Used to compare a proposal with the case corpus.
 */
export function changedHunks(before: string, edits: TextEdit[]): string[] {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const after = applyEdits(before, sorted);
  const ranges: Array<{ start: number; end: number }> = [];
  let shift = 0;
  for (const e of sorted) {
    ranges.push({ start: e.start + shift, end: e.start + shift + e.text.length });
    shift += e.text.length - (e.end - e.start);
  }
  const lineStart = (p: number): number => { const i = after.lastIndexOf('\n', Math.max(0, p) - 1); return p <= 0 ? 0 : i + 1; };
  const lineEnd = (p: number): number => { const i = after.indexOf('\n', p); return i < 0 ? after.length : i; };
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of ranges) {
    const s = lineStart(r.start);
    const e = lineEnd(Math.max(r.start, r.end - 1));
    const last = merged[merged.length - 1];
    if (last && s <= last.end + 1) last.end = Math.max(last.end, e); else merged.push({ start: s, end: e });
  }
  return merged.map((m) => after.slice(m.start, m.end).replace(/\r$/, '').replace(/\r\n/g, '\n'));
}
