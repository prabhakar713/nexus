import { readFileSync } from 'node:fs';

/**
 * The owner-interview template (SPEC 2.7) and the BL-02 evaluation. The evaluation reports COUNTS only (markers, empty sections, empty header fields):
 * it never quotes a line of the notes.
 */

export const INTERVIEW_TEMPLATE_FILE = new URL('../../data/baseline/interview-notes.template.md', import.meta.url);
export const REQUIRED_MARKER = '[[REQUIRED';
export const HEADER_FIELDS = ['Service', 'Interviewed role', 'Interviewer', 'Date', 'Change ticket'] as const;
export const SECTION_COUNT = 8;

/** The shipped template, LF line endings. */
export function loadInterviewTemplate(): string {
  return readFileSync(INTERVIEW_TEMPLATE_FILE, 'utf8').replace(/\r\n/g, '\n');
}

export interface InterviewEvaluation {
  complete: boolean;
  /** Occurrences of `[[REQUIRED` outside HTML comments. */
  markers: number;
  /** Sections 1..8 with no line of at least 3 non-space characters (a section that is missing counts as empty). */
  emptySections: number;
  /** Header fields (Service, Interviewed role, Interviewer, Date, Change ticket) that are missing or empty. */
  emptyHeaders: number;
}

/** A marker, with its optional note, up to the closing brackets or the end of the line. */
const MARKER_RE = /\[\[REQUIRED[^\]\n]*(?:\]\])?/g;

function stripComments(text: string): string {
  // An unterminated comment is NOT treated as a comment: it must not hide the rest of the file from the check.
  return text.replace(/<!--[\s\S]*?-->/g, '');
}

const significant = (line: string): number => line.replace(MARKER_RE, '').replace(/\s+/g, '').length;

export function evaluateInterview(rawText: string): InterviewEvaluation {
  const text = stripComments(rawText.replace(/\r\n?/g, '\n'));
  const lines = text.split('\n');
  const markers = (text.match(/\[\[REQUIRED/g) ?? []).length;

  let emptyHeaders = 0;
  for (const field of HEADER_FIELDS) {
    const re = new RegExp(`^\\s*${field}\\s*:(.*)$`, 'i');
    let filled = false;
    for (const line of lines) {
      if (/^##\s/.test(line)) break; // headers sit above the first section
      const m = re.exec(line);
      if (m) { filled = significant(m[1]!) >= 1; break; }
    }
    if (!filled) emptyHeaders++;
  }

  const filledSection = new Array<boolean>(SECTION_COUNT + 1).fill(false);
  let current: number | null = null;
  for (const line of lines) {
    const h = /^##\s+(\d+)\./.exec(line);
    if (h) { const n = Number(h[1]); current = n >= 1 && n <= SECTION_COUNT ? n : null; continue; }
    if (/^##\s/.test(line)) { current = null; continue; }
    if (current !== null && significant(line) >= 3) filledSection[current] = true;
  }
  let emptySections = 0;
  for (let n = 1; n <= SECTION_COUNT; n++) if (!filledSection[n]) emptySections++;

  return { complete: markers === 0 && emptySections === 0 && emptyHeaders === 0, markers, emptySections, emptyHeaders };
}

export function describeInterview(e: InterviewEvaluation): string {
  return `${e.markers} [[REQUIRED]] marker(s) remain; ${e.emptySections} section(s) empty or missing; ${e.emptyHeaders} header field(s) empty`;
}
