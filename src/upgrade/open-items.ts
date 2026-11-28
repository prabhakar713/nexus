/**
 * Open items of an upgrade run (T51, UX design 05 section 3): everything a person must still look at, with stable ids OI-001...
 * Sorted by severity, then file, then line. Every note is a FIXED string from the rule or recipe tables, never text taken from the
 * user's source, so an open item can never carry source code or a secret. File names and line numbers only.
 */
import { ALL_RULES, type Severity } from '../detect/rules.js';
import type { DetectReport } from '../detect/index.js';
import type { CertsReport } from '../commands/certs.js';
import type { DepsReport } from '../commands/deps.js';
import type { BumpReport } from '../commands/bump-runtime.js';
import type { LeftSite } from './state.js';
import { toPosix } from './evidence.js';

export interface OpenItem {
  id: string;
  kind: 'FINDING' | 'REVIEW' | 'UNPROVEN' | 'CERT' | 'DEPENDENCY' | 'RUNTIME';
  code: string | null;
  recipe: string | null;
  severity: Severity | null;
  confidence: 'SAFE' | 'REVIEW' | 'UNPROVEN' | null;
  file: string;
  line: number | null;
  note: string;
}

const UNPROVEN_CODES: Record<string, string> = {
  'dynamic-require': 'NX-U001', 'dynamic-import': 'NX-U002', 'computed-property': 'NX-U003', spread: 'NX-U004',
  'unresolved-binding': 'NX-U005', 'reassignable-alias': 'NX-U006', 'unknown-arguments': 'NX-U007',
};
const UNPROVEN_NOTE = 'NEXUS cannot see what this line really calls, so it neither fixes nor clears it.';

const RANK: Record<string, number> = { 'must-fix': 0, 'requires-testing': 1, verify: 2, recommended: 3 };
const ruleMessage = new Map(ALL_RULES.map((r) => [r.id, r.message]));

export const cap = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 3) + '...' : t;
};

export interface OpenItemSources {
  detect: DetectReport | null;
  leftSites: LeftSite[];
  certs: CertsReport | null;
  /** Dependency report for the target Node 24 (the only one with database verdicts). */
  deps24: DepsReport | null;
  /** Dry-run preview of the runtime declarations. Null when it was not computed. */
  runtime: BumpReport | null;
  /** Packages a person accepted with --accept-dep: they are recorded as acceptances, not as open items. */
  accepted: string[];
  /** Node major named in the runtime note. */
  runtimeNote: string;
}

export function collectOpenItems(s: OpenItemSources): OpenItem[] {
  const items: Array<Omit<OpenItem, 'id'>> = [];
  for (const f of s.detect?.findings ?? []) {
    items.push({ kind: 'FINDING', code: f.ruleId, recipe: null, severity: f.severity, confidence: f.confidence, file: toPosix(f.file), line: f.line, note: cap(ruleMessage.get(f.ruleId) ?? f.message, 110) });
  }
  for (const u of s.detect?.unproven ?? []) {
    items.push({ kind: 'UNPROVEN', code: UNPROVEN_CODES[u.reason] ?? null, recipe: null, severity: null, confidence: 'UNPROVEN', file: toPosix(u.file), line: u.line, note: UNPROVEN_NOTE });
  }
  for (const site of s.leftSites) {
    items.push({ kind: site.confidence === 'UNPROVEN' ? 'UNPROVEN' : 'REVIEW', code: null, recipe: site.recipe, severity: null, confidence: site.confidence, file: toPosix(site.file), line: site.line, note: `Left unchanged: ${cap(site.reason, 60)}.` });
  }
  for (const c of s.certs?.certificates ?? []) {
    if (c.weak) items.push({ kind: 'CERT', code: 'NX-W404', recipe: null, severity: null, confidence: null, file: toPosix(c.file), line: null, note: 'A certificate has a weak key.' });
  }
  for (const k of s.certs?.privateKeys ?? []) items.push({ kind: 'CERT', code: 'NX-W405', recipe: null, severity: null, confidence: null, file: toPosix(k.file), line: null, note: 'A private key file is in the project.' });
  for (const k of s.certs?.cannotInspect ?? []) items.push({ kind: 'CERT', code: null, recipe: null, severity: null, confidence: null, file: toPosix(k.file), line: null, note: 'A binary keystore that NEXUS cannot inspect.' });
  for (const e of s.certs?.errors ?? []) items.push({ kind: 'CERT', code: null, recipe: null, severity: null, confidence: null, file: toPosix(e.file), line: null, note: 'A certificate file that could not be read.' });
  for (const f of s.deps24?.compat.evaluated ? s.deps24.compat.findings ?? [] : []) {
    if ((f.verdict === 'replace' || f.verdict === 'upgrade') && !s.accepted.includes(f.package)) {
      items.push({ kind: 'DEPENDENCY', code: 'NX-W411', recipe: null, severity: null, confidence: f.confidence, file: 'package-lock.json', line: null, note: cap(`${f.package}${f.version ? ' ' + f.version : ''}: database verdict ${f.verdict} for Node 24.`, 110) });
    }
  }
  for (const r of s.runtime?.sites ?? []) {
    items.push({ kind: 'RUNTIME', code: 'NX-W312', recipe: null, severity: null, confidence: r.confidence, file: toPosix(r.file), line: r.startLine, note: `Runtime declaration still names ${s.runtimeNote}.` });
  }
  items.sort((a, b) => (a.severity === null ? 4 : RANK[a.severity]!) - (b.severity === null ? 4 : RANK[b.severity]!) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.kind.localeCompare(b.kind) || (a.code ?? '').localeCompare(b.code ?? ''));
  return items.map((it, i) => ({ id: `OI-${String(i + 1).padStart(3, '0')}`, ...it }));
}

/** Counts for the verdict function. */
export function countOpen(items: OpenItem[]): { mustFix: number; review: number; unproven: number; finding: number; dependency: number; runtime: number; cert: number } {
  const c = { mustFix: 0, review: 0, unproven: 0, finding: 0, dependency: 0, runtime: 0, cert: 0 };
  for (const i of items) {
    if (i.kind === 'FINDING') { if (i.severity === 'must-fix') c.mustFix++; else c.finding++; }
    else if (i.kind === 'REVIEW') c.review++;
    else if (i.kind === 'UNPROVEN') c.unproven++;
    else if (i.kind === 'DEPENDENCY') c.dependency++;
    else if (i.kind === 'RUNTIME') c.runtime++;
    else c.cert++;
  }
  return c;
}
