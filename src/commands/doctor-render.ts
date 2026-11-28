/**
 * Text and JSON views of a doctor report (T50, 02-doctor.md section 7, 06-windows-accessibility.md section 3).
 * Pure: facts about the terminal come in as arguments. ASCII only, at most 80 columns (a single word longer than that is never split),
 * status words first (OK, WARN, FAIL), colour only when allowed (colorEnabled), one `Fix:` line under every non-OK line, a final `Next:` line.
 * Nothing here can print a value that is not already in the report; the report holds no secret by construction.
 */
import type { DoctorCheckV2, DoctorReportV2 } from './doctor-v2.js';
import { asciiFold, colorEnabled, paintWord, wrapText, type ColorFacts } from '../core/text-util.js';

export interface RenderOptions {
  /** Accessible mode: no rule lines, no alignment columns, flush-left lines that read well in a screen reader. */
  accessible?: boolean;
  color: ColorFacts;
  /** The --project value as typed, used in the `Next:` line. */
  typedProject?: string;
}

const WIDTH = 78;
const REGISTRY = new Set(['leap-npmrc', 'leap-host', 'project-npmrc']);
const PROVIDERS = new Set(['node-providers', 'docker']);

function group(c: DoctorCheckV2): string {
  if (c.scope === 'project') return 'service';
  if (REGISTRY.has(c.name)) return 'registry';
  if (PROVIDERS.has(c.name)) return 'providers';
  return 'computer';
}

const WORD: Record<DoctorCheckV2['status'], string> = { ok: 'OK', warn: 'WARN', fail: 'FAIL' };

/** The exact JSON text: indented two spaces, LF, trailing newline. The report is already free of secrets. */
export function renderDoctorJson(r: DoctorReportV2): string {
  return JSON.stringify(r, null, 2) + '\n';
}

export function headline(r: DoctorReportV2): string {
  const n = r.counts.fail + r.counts.warn;
  if (r.counts.fail > 0) return `${r.counts.fail} to fix`;
  return n === 0 ? 'everything looks fine' : `${n} ${n === 1 ? 'problem' : 'problems'} to look at`;
}

export function nextLine(r: DoctorReportV2, typedProject?: string): string {
  const firstFail = r.checks.find((c) => c.status === 'fail');
  if (firstFail) return `Next: ${firstFail.fix ?? 'fix the FAIL line above, then run doctor again.'}`;
  const safe = typedProject !== undefined && !/["\r\n]/.test(typedProject) ? typedProject : null;
  if (r.project !== null) return `Next: nexus upgrade --project "${safe ?? r.project}"`;
  return 'Next: nexus doctor --project "<service folder>"';
}

export function renderDoctorText(r: DoctorReportV2, o: RenderOptions): string {
  const color = colorEnabled(o.color);
  const lines: string[] = [];
  const acc = o.accessible === true;
  const rule = '-'.repeat(77);
  const head = headline(r);
  if (acc) lines.push(`NEXUS doctor: ${head}.`);
  else lines.push('NEXUS doctor' + ' '.repeat(Math.max(1, WIDTH - 'NEXUS doctor'.length - head.length)) + head, rule);

  const titles: Record<string, string> = { computer: 'This computer', registry: 'Registry', providers: 'Node versions you can validate with', service: `This service: ${r.project ?? ''}` };
  for (const g of ['computer', 'registry', 'providers', 'service']) {
    const items = r.checks.filter((c) => group(c) === g);
    if (items.length === 0) continue;
    if (acc) lines.push('', `${titles[g]}:`);
    else lines.push(titles[g]);
    for (const c of items) {
      const word = WORD[c.status];
      const shown = paintWord(word, color);
      const pad = ' '.repeat(Math.max(1, 6 - word.length));
      const body = asciiFold(c.detail) + (c.status !== 'ok' && c.code ? ` (${c.code})` : '');
      const indent = acc ? '' : '  ';
      const hang = indent + ' '.repeat(word.length + pad.length);
      const wrapped = wrapText(body, WIDTH, hang, indent + word + pad);
      // wrapText measured the plain word; swap it for the painted one (escape codes only exist when colour is on)
      wrapped[0] = indent + shown + pad + wrapped[0].slice((indent + word + pad).length);
      lines.push(...wrapped);
      if (c.status !== 'ok' && c.fix) lines.push(...wrapText(`Fix: ${asciiFold(c.fix)}`, WIDTH, acc ? '     ' : '        ', acc ? '' : '        '));
      if (acc && c.status !== 'ok') lines.push('');
    }
  }
  if (acc) { while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop(); lines.push(''); } else lines.push(rule);
  const verdict = r.counts.fail > 0 ? 'Fix the FAIL lines first.' : 'Safe to continue.';
  lines.push(`${r.counts.fail} failed, ${r.counts.warn} ${r.counts.warn === 1 ? 'warning' : 'warnings'}, ${r.counts.ok} ok. ${verdict}`);
  lines.push(...wrapText(asciiFold(nextLine(r, o.typedProject)), WIDTH, '      ', ''));
  return lines.join('\n') + '\n';
}
