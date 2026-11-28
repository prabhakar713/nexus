import { ts } from 'ts-morph';
import { parseAllDocuments } from 'yaml';

/**
 * The post-edit syntax check for NON-CODE files (T36), the analogue of verifyReparse for source files. It proves that an edit did not break the file:
 *  - every file: the number of line breaks is unchanged (a config recipe never joins or splits lines);
 *  - JSON (package.json): the text must still parse with JSON.parse when it parsed before, and the TypeScript JSON parser must report no new diagnostic;
 *  - YAML (.yml, .yaml): the yaml library must report no new error in any document;
 *  - Dockerfile: the sequence of instruction keywords is unchanged and every single-line exec-form (JSON array) instruction still parses;
 *  - .nvmrc, .node-version, .tool-versions: the first token of every non-blank line that had one still has one.
 * Pure: it reads two strings. Returns an error message or null. Texts are WITHOUT a byte-order mark.
 */
const count = (s: string, ch: string): number => { let n = 0; for (let i = s.indexOf(ch); i >= 0; i = s.indexOf(ch, i + 1)) n++; return n; };

function jsonOk(text: string): boolean { try { JSON.parse(text.replace(/^\uFEFF/, '')); return true; } catch { return false; } }
/** parseDiagnostics is not in the public typings of the TypeScript JSON parser; it is the list of syntax errors it found. */
function jsonDiagnostics(text: string): number { return ((ts.parseJsonText('x.json', text) as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length; }
function yamlErrors(text: string): number {
  const docs = parseAllDocuments(text);
  return (Array.isArray(docs) ? docs : [docs]).reduce((n, d) => n + d.errors.length, 0);
}

function dockerKeywords(text: string): string[] {
  const out: string[] = [];
  let continued = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^\s*#/.test(line)) continue;
    const was = continued;
    continued = /[\\`]\s*$/.test(line);
    if (was) continue;
    const m = /^\s*([A-Za-z]+)\b/.exec(line);
    if (m) out.push(m[1]!.toUpperCase());
  }
  return out;
}

/** For every instruction line that takes an exec-form array: does its argument still parse as a JSON array of strings? */
function execForms(text: string): boolean[] {
  const out: boolean[] = [];
  let continued = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^\s*#/.test(line)) continue;
    const was = continued;
    continued = /[\\`]\s*$/.test(line);
    if (was || continued) continue;
    const m = /^\s*(?:CMD|ENTRYPOINT|RUN|SHELL)\s+(\[.*\])\s*$/i.exec(line);
    if (!m) continue;
    try { const v: unknown = JSON.parse(m[1]!); out.push(Array.isArray(v) && v.every((x) => typeof x === 'string')); } catch { out.push(false); }
  }
  return out;
}

const firstTokens = (text: string): number[] => text.split('\n').map((l) => (l.replace(/\r$/, '').replace(/#.*$/, '').trim() === '' ? 0 : 1));

export function verifyConfigReparse(file: string, before: string, after: string): string | null {
  if (count(before, '\n') !== count(after, '\n') || count(before, '\r') !== count(after, '\r')) return 'the edit changed the number of lines';
  const base = file.replace(/\\/g, '/').split('/').pop() ?? file;
  const lower = base.toLowerCase();
  if (lower.endsWith('.json')) {
    if (jsonOk(before) && !jsonOk(after)) return 'the edited JSON file does not parse';
    if (jsonDiagnostics(after) > jsonDiagnostics(before)) return 'the edited JSON file has a new syntax error';
  } else if (/\.ya?ml$/.test(lower)) {
    if (yamlErrors(after) > yamlErrors(before)) return 'the edited YAML file has a new syntax error';
  } else if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || lower.endsWith('.dockerfile')) {
    const a = dockerKeywords(before);
    const b = dockerKeywords(after);
    if (a.length !== b.length || a.some((k, i) => k !== b[i])) return 'the edit changed the Dockerfile instructions';
    const ea = execForms(before);
    const eb = execForms(after);
    if (ea.length !== eb.length || ea.some((ok, i) => ok && !eb[i])) return 'the edit broke an exec-form (JSON array) instruction';
  } else if (base === '.nvmrc' || base === '.node-version' || base === '.tool-versions') {
    const a = firstTokens(before);
    const b = firstTokens(after);
    if (a.some((v, i) => v !== b[i])) return 'the edit left a version line empty';
  }
  return null;
}
