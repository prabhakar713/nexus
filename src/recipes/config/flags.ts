import { ts } from 'ts-morph';
import { baseName, physicalLines } from './shared.js';
import { parseJsonDoc, propsNamed, objectValue } from './json.js';

/**
 * Finds the Node.js command-line flags a project passes (T36), for nexus.cfg.node-flags and nexus.cfg.node-flags-hygiene.
 * A flag counts only where Node itself reads it:
 *  - after a node, nodejs, nodemon or ts-node command word and BEFORE the script name (a flag after the script belongs to the script);
 *  - inside a NODE_OPTIONS value (an assignment before any command, a cross-env pair, or a Dockerfile ENV);
 *  - as an element of a Dockerfile exec-form array whose first element is node.
 * Sources: package.json "scripts" values and the Dockerfile instructions CMD, ENTRYPOINT, RUN and ENV. Pure text scanning, no shell is run.
 * Anything it cannot place with certainty is not reported (a missed flag is a lesser fault than an edited argument).
 */
export interface FlagHit {
  /** The flag name without any =value. */
  name: string;
  /** The token has an =value part. */
  hasValue: boolean;
  /** The token is quoted or escaped, so editing it in place is not provable. */
  quoted: boolean;
  /** Where the flag token itself is: [start, end). For an exec-form element this is the text between its quotes. */
  start: number;
  end: number;
  kind: 'option' | 'node-options' | 'exec';
  /** The range to delete to remove the flag cleanly (the flag and one adjacent separator), or null when removal is not provably safe. */
  removal: { start: number; end: number } | null;
}

const NODE_COMMANDS = new Set(['node', 'nodejs', 'nodemon', 'ts-node']);
const WRAPPERS = new Set(['env', 'cross-env', 'npx', 'exec', 'time', 'sudo', 'nohup']);
/** Node options that take the next token as their value when written without =. */
const VALUE_OPTIONS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--eval', '-e', '--print', '-p', '--conditions', '-C', '--input-type']);

interface Tok { start: number; end: number; op: boolean }
interface Mode { json: boolean; docker: boolean; esc: string }

const isWs = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\r' || c === '\n';

/** After an escape character (docker) at i: the index after a line continuation, or -1 when it is not one. */
function continuationEnd(text: string, i: number, to: number): number {
  let j = i + 1;
  while (j < to && (text[j] === ' ' || text[j] === '\t')) j++;
  if (text[j] === '\r') j++;
  return text[j] === '\n' ? j + 1 : -1;
}

function tokenize(text: string, from: number, to: number, mode: Mode): Tok[] {
  const toks: Tok[] = [];
  let i = from;
  while (i < to) {
    const c = text[i]!;
    if (isWs(c)) { i++; continue; }
    if (mode.docker && c === mode.esc) {
      const e = continuationEnd(text, i, to);
      if (e >= 0) { i = e; continue; }
    }
    if (mode.docker && c === '#') {
      const nl = text.lastIndexOf('\n', i - 1);
      if (nl >= from && text.slice(nl + 1, i).trim() === '') { const end = text.indexOf('\n', i); i = end < 0 || end >= to ? to : end + 1; continue; }
    }
    if ((c === '&' && text[i + 1] === '&') || (c === '|' && text[i + 1] === '|')) { toks.push({ start: i, end: i + 2, op: true }); i += 2; continue; }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')') { toks.push({ start: i, end: i + 1, op: true }); i++; continue; }
    let j = i;
    let q: string | null = null;
    while (j < to) {
      const d = text[j]!;
      if (q === null) {
        if (isWs(d) || d === ';' || d === '|' || d === '&' || d === '(' || d === ')') break;
        if (mode.docker && d === mode.esc) { if (continuationEnd(text, j, to) >= 0) break; j += 2; continue; }
        if (mode.json && d === '\\') { if (text[j + 1] === '"') { q = '\\"'; j += 2; } else j += 2; continue; }
        if (d === '"' || d === "'") { q = d; j++; continue; }
        j++;
      } else if (q === '\\"') {
        if (d === '\\' && text[j + 1] === '"') { q = null; j += 2; } else if (d === '\\') j += 2; else j++;
      } else if (q === '"') {
        if (d === '\\') j += 2; else { if (d === '"') q = null; j++; }
      } else {
        if (d === "'") q = null;
        j++;
      }
    }
    j = Math.min(j, to);
    toks.push({ start: i, end: Math.max(j, i + 1), op: false });
    i = Math.max(j, i + 1);
  }
  return toks;
}

/** The token text with one pair of matching quotes removed (a quote may be \" in JSON text). */
function unquote(raw: string): { text: string; quoted: boolean } {
  if (raw.length >= 4 && raw.startsWith('\\"') && raw.endsWith('\\"')) return { text: raw.slice(2, -2), quoted: true };
  if (raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0]) return { text: raw.slice(1, -1), quoted: true };
  return { text: raw, quoted: raw.includes('\\') || raw.includes('"') || raw.includes("'") };
}

function commandName(raw: string): string {
  const t = unquote(raw).text.replace(/\\/g, '/');
  const base = t.slice(t.lastIndexOf('/') + 1).toLowerCase();
  return base.replace(/\.(exe|cmd|bat)$/, '');
}

/** Flags inside the value of a NODE_OPTIONS assignment or ENV. [from, to) is the value (without surrounding quotes). */
function nodeOptionsHits(text: string, from: number, to: number, esc: string | null): FlagHit[] {
  const out: FlagHit[] = [];
  const words = [...text.slice(from, to).matchAll(/[^ \t\r\n]+/g)].filter((m) => m[0] !== esc);
  for (const m of words) {
    const s = from + m.index!;
    const e = s + m[0].length;
    if (!m[0].startsWith('-')) continue;
    const eq = m[0].indexOf('=');
    const name = eq >= 0 ? m[0].slice(0, eq) : m[0];
    let removal: FlagHit['removal'] = null;
    let r = e;
    while (r < to && (text[r] === ' ' || text[r] === '\t')) r++;
    if (r > e) removal = { start: s, end: r };
    else {
      let l = s;
      while (l > from && (text[l - 1] === ' ' || text[l - 1] === '\t')) l--;
      if (l < s) removal = { start: l, end: e };
    }
    out.push({ name, hasValue: eq >= 0, quoted: m[0].includes('\\') || m[0].includes('"') || m[0].includes("'"), start: s, end: e, kind: 'node-options', removal });
  }
  return out;
}

/** The inside of a quoted span, or the span itself when it is not quoted. */
function valueSpan(raw: string, start: number): { from: number; to: number } | null {
  const end = start + raw.length;
  if (raw.length >= 4 && raw.startsWith('\\"') && raw.endsWith('\\"')) return { from: start + 2, to: end - 2 };
  if (raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0]) return { from: start + 1, to: end - 1 };
  if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('\\"')) return null; // an unbalanced quote: not provable
  return { from: start, to: end };
}

/** Scan one shell command line in [from, to). */
function scanShell(text: string, from: number, to: number, mode: Mode): FlagHit[] {
  const out: FlagHit[] = [];
  const toks = tokenize(text, from, to, mode);
  const segments: Tok[][] = [[]];
  for (const t of toks) { if (t.op) segments.push([]); else segments[segments.length - 1]!.push(t); }
  for (const seg of segments) {
    let i = 0;
    for (; i < seg.length; i++) {
      const raw = text.slice(seg[i]!.start, seg[i]!.end);
      const a = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(raw);
      if (a) {
        if (a[1] === 'NODE_OPTIONS') {
          const vs = valueSpan(raw.slice(a[0].length), seg[i]!.start + a[0].length);
          if (vs) out.push(...nodeOptionsHits(text, vs.from, vs.to, mode.docker ? mode.esc : null));
        }
        continue;
      }
      if (WRAPPERS.has(commandName(raw))) {
        while (i + 1 < seg.length && text.slice(seg[i + 1]!.start, seg[i + 1]!.end).startsWith('-')) i++;
        continue;
      }
      break;
    }
    if (i >= seg.length) continue;
    if (!NODE_COMMANDS.has(commandName(text.slice(seg[i]!.start, seg[i]!.end)))) continue;
    for (i++; i < seg.length; i++) {
      const t = seg[i]!;
      const raw = text.slice(t.start, t.end);
      const u = unquote(raw);
      if (u.text === '--' || !u.text.startsWith('-')) break;
      const eq = u.text.indexOf('=');
      const name = eq >= 0 ? u.text.slice(0, eq) : u.text;
      let removal: FlagHit['removal'] = null;
      if (!u.quoted) {
        let r = t.end;
        while (r < to && (text[r] === ' ' || text[r] === '\t')) r++;
        if (r > t.end) removal = { start: t.start, end: r };
        else {
          let l = t.start;
          while (l > from && (text[l - 1] === ' ' || text[l - 1] === '\t')) l--;
          if (l < t.start) removal = { start: l, end: t.end };
        }
      }
      out.push({ name, hasValue: eq >= 0, quoted: u.quoted, start: t.start, end: t.end, kind: 'option', removal });
      if (VALUE_OPTIONS.has(name) && eq < 0) i++;
    }
  }
  return out;
}

/** A Dockerfile exec-form array "[\"node\", \"--flag\", \"app.js\"]" in [from, to), or null when it is not one. */
function scanExec(text: string, from: number, to: number): FlagHit[] | null {
  const body = text.slice(from, to);
  const open = body.search(/\S/);
  if (open < 0 || body[open] !== '[') return null;
  const closeRel = body.lastIndexOf(']');
  if (closeRel < open || body.slice(closeRel + 1).trim() !== '') return null;
  const arrText = body.slice(open, closeRel + 1);
  let parsed: unknown;
  try { parsed = JSON.parse(arrText); } catch { return null; }
  if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === 'string')) return null;
  const base = from + open;
  const els = [...arrText.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => ({ start: base + m.index!, end: base + m.index! + m[0].length, raw: m[1]! }));
  if (els.length !== parsed.length || els.length === 0) return null;
  if (!NODE_COMMANDS.has(commandName(els[0]!.raw))) return [];
  const out: FlagHit[] = [];
  for (let i = 1; i < els.length; i++) {
    const el = els[i]!;
    if (!el.raw.startsWith('-')) break;
    const eq = el.raw.indexOf('=');
    const name = eq >= 0 ? el.raw.slice(0, eq) : el.raw;
    const plain = !el.raw.includes('\\');
    let removal: FlagHit['removal'] = null;
    if (plain) {
      // the element and the separator BEFORE it (", "): adjacent removals then never overlap and the array stays valid
      let l = el.start;
      while (l > base && (text[l - 1] === ' ' || text[l - 1] === '\t')) l--;
      if (text[l - 1] === ',') { l--; while (l > base && (text[l - 1] === ' ' || text[l - 1] === '\t')) l--; removal = { start: l, end: el.end }; }
    }
    // start/end are the text BETWEEN the quotes (a rename must keep them); the removal range covers the quotes and the separator
    out.push({ name, hasValue: eq >= 0, quoted: !plain, start: el.start + 1, end: el.end - 1, kind: 'exec', removal });
    if (VALUE_OPTIONS.has(name) && eq < 0) i++;
  }
  return out;
}

function dockerEscape(text: string): string {
  for (const l of physicalLines(text)) {
    const m = /^\s*#\s*([A-Za-z]+)\s*=\s*(\S+)\s*$/.exec(l.raw);
    if (!m) break;
    if (m[1]!.toLowerCase() === 'escape' && (m[2] === '`' || m[2] === '\\')) return m[2];
  }
  return '\\';
}

function scanDockerfile(text: string): FlagHit[] {
  const out: FlagHit[] = [];
  const esc = dockerEscape(text);
  const mode: Mode = { json: false, docker: true, esc };
  const lines = physicalLines(text);
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (/^\s*#/.test(l.raw)) { i++; continue; }
    let last = i;
    while (last < lines.length - 1) {
      const cur = lines[last]!;
      if (/^\s*#/.test(cur.raw) && last > i) { last++; continue; } // comment inside a continued instruction
      if (!cur.raw.trimEnd().endsWith(esc)) break;
      last++;
    }
    const m = /^(\s*)([A-Za-z]+)(\s+|$)/.exec(l.raw);
    if (m) {
      const kw = m[2]!.toUpperCase();
      const argFrom = l.start + m[0].length;
      const argTo = lines[last]!.end;
      if (kw === 'CMD' || kw === 'ENTRYPOINT' || kw === 'RUN') {
        const exec = scanExec(text, argFrom, argTo);
        if (exec !== null) out.push(...exec);
        else {
          let from = argFrom;
          for (const t of tokenize(text, argFrom, argTo, mode)) { // RUN --mount=... --network=... precede the command
            if (t.op || !text.slice(t.start, t.end).startsWith('--')) break;
            from = t.end;
          }
          out.push(...scanShell(text, kw === 'RUN' ? from : argFrom, argTo, mode));
        }
      } else if (kw === 'ENV') {
        const toks = tokenize(text, argFrom, argTo, mode).filter((t) => !t.op);
        const first = toks[0] ? text.slice(toks[0].start, toks[0].end) : '';
        if (first === 'NODE_OPTIONS' && toks.length >= 2) { // legacy form: ENV NODE_OPTIONS --a --b
          const vs = valueSpan(text.slice(toks[1]!.start, toks[toks.length - 1]!.end), toks[1]!.start);
          if (vs) out.push(...nodeOptionsHits(text, vs.from, vs.to, esc));
        } else {
          for (const t of toks) {
            const raw = text.slice(t.start, t.end);
            const a = /^NODE_OPTIONS=/.exec(raw);
            if (!a) continue;
            const vs = valueSpan(raw.slice(a[0].length), t.start + a[0].length);
            if (vs) out.push(...nodeOptionsHits(text, vs.from, vs.to, esc));
          }
        }
      }
    }
    i = last + 1;
  }
  return out.map((h) => (h.removal && leavesEmptyContinuation(text, h, esc) ? { ...h, removal: null } : h));
}

/** Removing the flag would leave its physical line holding nothing but the continuation character (an "empty continuation line"). */
function leavesEmptyContinuation(text: string, h: FlagHit, esc: string): boolean {
  const ls = text.lastIndexOf('\n', h.start - 1) + 1;
  const nl = text.indexOf('\n', h.start);
  const le = nl < 0 ? text.length : nl;
  const r = h.removal!;
  const rest = (text.slice(ls, Math.max(ls, r.start)) + text.slice(Math.min(le, r.end), le)).replace(/\r$/, '');
  return rest.trim() === '' || rest.trim() === esc;
}

function scanPackageJson(text: string): FlagHit[] {
  const doc = parseJsonDoc(text);
  if (!doc) return [];
  const out: FlagHit[] = [];
  const mode: Mode = { json: true, docker: false, esc: '\\' };
  for (const scripts of propsNamed(doc.root, 'scripts')) {
    const obj = objectValue(scripts);
    if (!obj) continue;
    for (const p of obj.properties) {
      if (!ts.isPropertyAssignment(p) || !ts.isStringLiteral(p.initializer)) continue;
      const from = p.initializer.getStart(doc.sf) + 1;
      const to = p.initializer.end - 1;
      out.push(...scanShell(doc.sf.text, from, to, mode));
    }
  }
  return out;
}

/**
 * The ranges to delete for a set of hits that are ALL being removed, so no two ranges overlap (a flag's own separator may already be
 * covered by the removal of its neighbour; the later range is then trimmed to start where the earlier one ends). null: not provably safe.
 */
export function planRemovals(hits: FlagHit[]): Array<{ start: number; end: number } | null> {
  let prevEnd = -1;
  return hits.map((h) => {
    if (!h.removal) return null;
    const start = Math.max(h.removal.start, prevEnd);
    if (start >= h.removal.end) return null;
    prevEnd = h.removal.end;
    return { start, end: h.removal.end };
  });
}

/** Every flag hit in a package.json or Dockerfile, sorted by position. [] for any other file. */
export function collectFlagHits(file: { path: string; text: string }): FlagHit[] {
  const base = baseName(file.path);
  const lower = base.toLowerCase();
  let hits: FlagHit[] = [];
  if (base === 'package.json') hits = scanPackageJson(file.text);
  else if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || lower.endsWith('.dockerfile')) hits = scanDockerfile(file.text);
  return hits.sort((a, b) => a.start - b.start);
}
