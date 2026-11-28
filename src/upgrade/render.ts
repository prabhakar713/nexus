/**
 * Text output of `nexus upgrade` (T53 part a, UX design 06 sections 3 and 4). One screen model, two renderings:
 *  - default text: ASCII, at most 80 columns, status WORDS (OK, WARN, FAIL, NOT RUN, SKIPPED, RUNNING) before any colour, rule lines of "=";
 *  - accessible text: no rule lines, one fact per line, status word first, single spaces.
 * Colour only duplicates a word that is always printed, and only when all hold: standard output is a terminal, NO_COLOR is unset or empty,
 * TERM is not "dumb", and --color never was not given. `--color always` overrides the terminal test and NO_COLOR (an explicit flag wins).
 * No spinners, no carriage returns, no cursor movement. Pure: no file access.
 */
export type Word = 'OK' | 'WARN' | 'FAIL' | 'NOT RUN' | 'SKIPPED' | 'RUNNING';

export type ScreenItem =
  | { k: 'title'; text: string; right?: string }
  | { k: 'para'; text: string }
  | { k: 'blank' }
  | { k: 'stage'; label: string; name: string; status: Word; detail: string }
  | { k: 'hop'; text: string }
  | { k: 'kv'; label: string; value: string }
  | { k: 'prompt'; text: string; answer: 'y' | 'n' }
  | { k: 'rule' }
  | { k: 'head'; prefix: string; verdict: 'GREEN' | 'AMBER' | 'RED'; tail: string }
  | { k: 'line'; text: string }
  | { k: 'row'; label: string; value: string }
  | { k: 'next'; text: string };

export interface RenderOptions { accessible: boolean; ascii: boolean; color: boolean }

export const WIDTH = 80;
const PARA = 72;
const RULE = '='.repeat(76);

/** The colour decision (UX 06 section 3). */
export function useColor(o: { color: 'auto' | 'never' | 'always'; isTTY: boolean; env: Record<string, string | undefined>; accessible: boolean }): boolean {
  if (o.color === 'never') return false;
  if (o.color === 'always') return true;
  if (o.accessible) return false;
  const noColor = o.env.NO_COLOR ?? '';
  return o.isTTY && noColor === '' && (o.env.TERM ?? '') !== 'dumb';
}

const ESC = String.fromCharCode(27);
const RED = `${ESC}[1;31m`;
const AMBER = `${ESC}[1;33m`;
const OFF = `${ESC}[0m`;
const paint = (word: string, on: boolean): string => {
  if (!on) return word;
  if (word === 'FAIL' || word === 'RED') return RED + word + OFF;
  if (word === 'WARN' || word === 'AMBER') return AMBER + word + OFF;
  return word; // OK and GREEN stay plain: red against green is the commonest colour-blind confusion
};

/** Greedy word wrap. A word longer than the width (a path) is never split. */
export function wrap(text: string, width: number, first: string, hang: string): string[] {
  const words = text.split(/\s+/).filter((w) => w !== '');
  const lines: string[] = [];
  let cur = first;
  let curHasWord = false;
  for (const w of words) {
    if (!curHasWord) { cur += w; curHasWord = true; continue; }
    if (cur.length + 1 + w.length > width) {
      lines.push(cur);
      cur = hang + w;
    } else cur += ' ' + w;
  }
  lines.push(cur);
  return lines;
}

function stageLine(i: Extract<ScreenItem, { k: 'stage' }>, color: boolean): string[] {
  const head = `  ${i.label.padEnd(6)}  ${i.name.padEnd(10)}  `;
  const status = paint(i.status, color) + ' '.repeat(Math.max(0, 7 - i.status.length));
  const pad = ' '.repeat(31);
  const lines = wrap(i.detail, 78, pad, pad); // detail column: 47 characters, so a stage line never passes 78
  const first = (lines[0] ?? pad).slice(31);
  return [`${head}${status}  ${first}`.replace(/\s+$/, ''), ...lines.slice(1)];
}

export function renderScreen(items: ScreenItem[], o: RenderOptions): string {
  const out: string[] = [];
  for (const i of items) {
    switch (i.k) {
      case 'blank': out.push(''); break;
      case 'title':
        if (o.accessible) out.push(i.right ? `${i.text} ${i.right}` : i.text);
        else out.push(i.right ? i.text + ' '.repeat(Math.max(1, 74 - i.text.length - i.right.length)) + i.right : i.text);
        break;
      case 'para': out.push(...(o.accessible ? [i.text] : wrap(i.text, PARA, '', ''))); break;
      case 'stage':
        if (o.accessible) out.push(`${i.status} ${i.name}: ${i.detail}`.replace(/\s+/g, ' '));
        else out.push(...stageLine(i, o.color));
        break;
      case 'hop': out.push(i.text); break;
      case 'kv':
        if (o.accessible) out.push(`${i.label}: ${i.value}`);
        else out.push(...wrap(i.value, 78, `  ${i.label.padEnd(13)}  `, ' '.repeat(17)));
        break;
      case 'prompt':
        if (o.accessible) out.push(`${i.text} [y/N] ${i.answer}`);
        else out.push(...wrap(`${i.text} [y/N] ${i.answer}`, PARA, '  ', '  '));
        break;
      case 'rule': if (!o.accessible) out.push(RULE); break;
      case 'head':
        out.push(o.accessible ? `${i.prefix.trim()} ${i.verdict}. ${i.tail.trim()}` : `${i.prefix}${paint(i.verdict, o.color)}${i.tail}`);
        break;
      case 'line': out.push(i.text); break;
      case 'row': out.push(...(o.accessible ? [`${i.label}: ${i.value.replace(/\s{2,}/g, ', ')}`] : wrap(i.value, 78, ` ${i.label.padEnd(10)} `, ' '.repeat(12)))); break;
      // A command is never wrapped: it must stay copyable, and the terminal wraps long values (UX 06 section 3).
      case 'next': out.push(...(o.accessible || /^nexus /.test(i.text) ? [`Next: ${i.text}`] : wrap(i.text, 78, 'Next: ', '      '))); break;
    }
  }
  let text = out.join('\n') + '\n';
  if (o.ascii) text = text.replace(/[^\u0000-\u007e\n]/g, '?');
  return text;
}
