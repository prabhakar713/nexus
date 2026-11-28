import { BaselineError, MAX_EVIDENCE_FILE_BYTES } from './schema.js';
import { readEvidenceText } from './io.js';

/**
 * A JUnit XML reader that takes the NUMERIC attributes of `<testsuite>` and `<testsuites>` only (`tests`, `failures`, `errors`, `skipped`, `time`) and
 * ignores everything else: names, messages, system-out, stack traces. A message such as `<failure message="...">` is skipped, never read, never stored.
 *
 * It is a small tokenizer, not a regular expression over the whole text, so an attribute value or a text node that looks like `tests="9"` cannot be
 * mistaken for an attribute. Comments, CDATA, processing instructions and DOCTYPE declarations are skipped; entities are never expanded.
 * Counts: the sum over the top-level `<testsuite>` elements; when there is none, the attributes of a root `<testsuites>`.
 */

export interface JunitCounts {
  total: number;
  failed: number; // failures + errors
  skipped: number;
  passed: number;
  /** Sum of `time` in milliseconds, or null when no suite carries `time`. */
  durationMs: number | null;
}

interface SuiteAttrs { tests: number | null; failures: number; errors: number; skipped: number; time: number | null }

const WANTED = new Set(['tests', 'failures', 'errors', 'skipped', 'time']);

function parseAttrs(xml: string, start: number): { attrs: Map<string, string>; end: number; selfClosing: boolean } {
  const attrs = new Map<string, string>();
  let i = start;
  for (;;) {
    while (i < xml.length && /\s/.test(xml[i]!)) i++;
    if (i >= xml.length) return { attrs, end: xml.length, selfClosing: false };
    if (xml[i] === '>') return { attrs, end: i + 1, selfClosing: false };
    if (xml[i] === '/' && xml[i + 1] === '>') return { attrs, end: i + 2, selfClosing: true };
    let j = i;
    while (j < xml.length && !/[\s=/>]/.test(xml[j]!)) j++;
    const name = xml.slice(i, j);
    i = j;
    while (i < xml.length && /\s/.test(xml[i]!)) i++;
    if (xml[i] !== '=') { if (j === start || name === '') i++; continue; } // attribute without a value (not XML): skip it
    i++;
    while (i < xml.length && /\s/.test(xml[i]!)) i++;
    const quote = xml[i];
    if (quote !== '"' && quote !== "'") { while (i < xml.length && !/[\s>]/.test(xml[i]!)) i++; continue; }
    const close = xml.indexOf(quote, i + 1);
    if (close === -1) return { attrs, end: xml.length, selfClosing: false };
    if (WANTED.has(name)) attrs.set(name, xml.slice(i + 1, close));
    i = close + 1;
  }
}

const count = (v: string | undefined): number | null => (v !== undefined && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : null);
const seconds = (v: string | undefined): number | null => (v !== undefined && /^\d{1,9}(?:\.\d{1,9})?$/.test(v.trim()) ? Number(v.trim()) : null);

function suiteOf(attrs: Map<string, string>): SuiteAttrs {
  return { tests: count(attrs.get('tests')), failures: count(attrs.get('failures')) ?? 0, errors: count(attrs.get('errors')) ?? 0, skipped: count(attrs.get('skipped')) ?? 0, time: seconds(attrs.get('time')) };
}

export function parseJunit(xml: string): JunitCounts {
  const stack: string[] = [];
  const suites: SuiteAttrs[] = [];
  let root: SuiteAttrs | null = null;
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e === -1 ? xml.length : e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt + 9); i = e === -1 ? xml.length : e + 3; continue; }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt + 2); i = e === -1 ? xml.length : e + 2; continue; }
    if (xml.startsWith('<!', lt)) {
      const bracket = xml.indexOf('[', lt);
      const gt = xml.indexOf('>', lt);
      if (bracket !== -1 && (gt === -1 || bracket < gt)) { const e = xml.indexOf(']>', bracket); i = e === -1 ? xml.length : e + 2; } else i = gt === -1 ? xml.length : gt + 1;
      continue;
    }
    if (xml[lt + 1] === '/') {
      const gt = xml.indexOf('>', lt);
      const name = xml.slice(lt + 2, gt === -1 ? xml.length : gt).trim();
      const at = stack.lastIndexOf(name);
      if (at !== -1) stack.length = at;
      i = gt === -1 ? xml.length : gt + 1;
      continue;
    }
    let j = lt + 1;
    while (j < xml.length && !/[\s/>]/.test(xml[j]!)) j++;
    const name = xml.slice(lt + 1, j);
    if (name === '') { i = lt + 1; continue; }
    const { attrs, end, selfClosing } = parseAttrs(xml, j);
    if (name === 'testsuites' && stack.length === 0 && root === null) root = suiteOf(attrs);
    else if (name === 'testsuite' && !stack.includes('testsuite')) suites.push(suiteOf(attrs));
    if (!selfClosing) stack.push(name);
    i = end;
  }
  const used = suites.length > 0 ? suites : root !== null ? [root] : [];
  if (used.length === 0) throw new BaselineError('JUNIT_INVALID', 'the JUnit file has no <testsuite> or <testsuites> element');
  let total = 0, failed = 0, skipped = 0;
  let time: number | null = null;
  for (const s of used) {
    if (s.tests === null) throw new BaselineError('JUNIT_INVALID', 'a <testsuite> has no numeric tests attribute');
    total += s.tests;
    failed += s.failures + s.errors;
    skipped += s.skipped;
    if (s.time !== null) time = (time ?? 0) + s.time;
  }
  if (failed + skipped > total) throw new BaselineError('COUNTS_INVALID', 'the JUnit counts are inconsistent (failures plus skipped exceed tests)');
  return { total, failed, skipped, passed: total - failed - skipped, durationMs: time === null ? null : Math.round(time * 1000) };
}

/** Read and parse a JUnit file (size limit 5 MiB, symbolic links refused). */
export function readJunit(file: string): JunitCounts {
  const r = readEvidenceText(file, MAX_EVIDENCE_FILE_BYTES);
  if (r.status === 'missing') throw new BaselineError('JUNIT_INVALID', 'the JUnit file was not found');
  if (r.status === 'error') throw new BaselineError('JUNIT_INVALID', r.message);
  return parseJunit(r.text);
}
