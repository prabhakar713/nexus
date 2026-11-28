import { lineOfOffset, lineStarts, type Site, type TextEdit } from '../../core/edit.js';
import type { RecipeContext } from '../../core/recipe.js';

/** Helpers shared by the config recipes (T36). Pure: text in, sites out. */

/** Forward slashes, no leading ./ or /. A Windows path (a\b\.nvmrc) and a posix path name the same file. */
export function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
}
export function baseName(p: string): string {
  const n = normPath(p);
  return n.slice(n.lastIndexOf('/') + 1);
}

/** The Node major the recipe moves to: the context target, else 24. */
export function targetOf(ctx?: RecipeContext): number {
  const t = ctx?.target;
  return typeof t === 'number' && Number.isInteger(t) && t > 0 ? t : 24;
}

/** The bank-approved exact release, only when it is a well-formed <target>.x.y. Anything else is ignored (never invented, never "fixed"). */
export function pinOf(ctx?: RecipeContext): string | null {
  const p = ctx?.pin;
  if (typeof p !== 'string' || !/^\d+\.\d+\.\d+$/.test(p)) return null;
  return Number(p.split('.')[0]) === targetOf(ctx) ? p : null;
}

/** 'final' unless the caller says this is an intermediate rung. An absent stage is a direct, explicit run. */
export function stageOf(ctx?: RecipeContext): 'rung' | 'final' {
  return ctx?.stage === 'rung' ? 'rung' : 'final';
}

/** LTS codenames by major (nodejs.org/en/about/previous-releases). The target's codename is where an lts/<codename> alias moves to. */
export const LTS_CODENAMES: Readonly<Record<number, string>> = {
  4: 'argon', 6: 'boron', 8: 'carbon', 10: 'dubnium', 12: 'erbium', 14: 'fermium', 16: 'gallium', 18: 'hydrogen', 20: 'iron', 22: 'jod', 24: 'krypton',
};
export function codenameMajor(name: string): number | null {
  const lower = name.toLowerCase();
  for (const [major, c] of Object.entries(LTS_CODENAMES)) if (c === lower) return Number(major);
  return null;
}

/** Builds sites with line numbers computed from the ORIGINAL text. Offsets are into the text the recipe was given. */
export class ConfigSites {
  readonly sites: Site[] = [];
  private readonly starts: number[];
  constructor(readonly text: string) { this.starts = lineStarts(text); }

  lineOf(offset: number): number { return lineOfOffset(this.starts, offset); }

  private span(from: number, to: number): { startLine: number; endLine: number } {
    return { startLine: this.lineOf(from), endLine: this.lineOf(Math.max(from, to - 1)) };
  }

  /** A site that will be rewritten. The reported lines are the span of its edits. */
  safe(reason: string, edits: TextEdit[]): Site {
    const lo = Math.min(...edits.map((e) => e.start));
    const hi = Math.max(...edits.map((e) => e.end));
    const site: Site = { confidence: 'SAFE', reason, ...this.span(lo, hi), edits };
    this.sites.push(site);
    return site;
  }

  /** A site that is reported and left unchanged. [from, to) locates it. */
  review(reason: string, from: number, to: number = from + 1): Site {
    const site: Site = { confidence: 'REVIEW', reason, ...this.span(from, to), edits: [] };
    this.sites.push(site);
    return site;
  }

  result(): Site[] {
    return [...this.sites].sort((a, b) => a.startLine - b.startLine || a.reason.localeCompare(b.reason));
  }
}

/** Physical lines with their start offsets; the terminator (\n or \r\n) is NOT part of `raw`. */
export function physicalLines(text: string): Array<{ raw: string; start: number; end: number }> {
  const out: Array<{ raw: string; start: number; end: number }> = [];
  let pos = 0;
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos);
    const stop = nl < 0 ? text.length : nl;
    const raw = text.slice(pos, stop).replace(/\r$/, '');
    out.push({ raw, start: pos, end: pos + raw.length });
    if (nl < 0) break;
    pos = nl + 1;
  }
  return out;
}
