/**
 * Small pure text helpers for the human views of explain and doctor (T49, T50; UX design 06 section 3).
 * ASCII only, at most 80 columns, colour only when allowed. No file system, no process access (callers pass tty and env facts).
 */

const FOLD: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u2192': '->', '\u00a0': ' ', '\u2022': '*', '\u2264': '<=', '\u2265': '>=',
};

/** Every character above 126 (and every control character except LF) becomes `?`, after a small fold of common typographic characters. */
export function asciiFold(text: string): string {
  let t = text;
  for (const [k, v] of Object.entries(FOLD)) t = t.split(k).join(v);
  return t.replace(/[^\n\x20-\x7e]/g, '?');
}

/** Wrap prose at `width` columns with a hanging indent. A single word longer than the width is not split. Output has no trailing spaces. */
export function wrapText(text: string, width = 78, indent = '', firstIndent = indent): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let cur = firstIndent;
  let curHasWord = false;
  for (const w of words) {
    if (curHasWord && cur.length + 1 + w.length > width) {
      lines.push(cur);
      cur = indent + w;
    } else {
      cur += (curHasWord ? ' ' : '') + w;
    }
    curHasWord = true;
  }
  if (curHasWord) lines.push(cur);
  return lines;
}

export interface ColorFacts {
  isTTY: boolean;
  env: { NO_COLOR?: string; TERM?: string };
  /** --color never | always | auto (default). */
  flag?: 'never' | 'always' | 'auto';
}

/**
 * Colour is off unless every condition holds (06 section 3): stdout is a terminal, NO_COLOR is unset or empty, TERM is not dumb, and
 * --color never was not given. --color always overrides the terminal test and TERM, but not a non-empty NO_COLOR... except that an explicit flag
 * wins over NO_COLOR as no-color.org allows. FORCE_COLOR is not read.
 */
export function colorEnabled(f: ColorFacts): boolean {
  if (f.flag === 'never') return false;
  if (f.flag === 'always') return true;
  if (f.env.NO_COLOR !== undefined && f.env.NO_COLOR !== '') return false;
  if (f.env.TERM === 'dumb') return false;
  return f.isTTY;
}

/** Wrap a status word in bold red (FAIL, RED) or bold yellow (WARN, AMBER). Other words are never coloured. */
export function paintWord(word: string, on: boolean): string {
  if (!on) return word;
  if (word === 'FAIL' || word === 'RED') return `\u001b[1;31m${word}\u001b[0m`;
  if (word === 'WARN' || word === 'AMBER') return `\u001b[1;33m${word}\u001b[0m`;
  return word;
}
