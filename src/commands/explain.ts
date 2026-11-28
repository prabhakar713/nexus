/**
 * `nexus explain <topic>` (T49, UX design 08 section 2.3). Plain-language lookup of an error code (NX-E/W/I), a detect rule (NX-R), an
 * unproven-site code (NX-U), a recipe id, or `path --from <major>` (the hop table computed from ALL_RULES and RECIPES, so it never goes stale).
 * Read-only: no project, no file system, no network, no clock. A pure handler: it returns a CommandResult and prints nothing.
 * Exit 0 when the topic is known; unknown topic is NX-E110 with up to three close matches, exit 2.
 */
import type { CommandResult } from '../core/cmd.js';
import { CATALOGUE, UNPROVEN_REASONS, entryFor, unprovenFor, formatRefusal } from '../core/error-catalogue.js';
import { ALL_RULES, type RuleMeta } from '../detect/rules.js';
import { RECIPES } from '../recipes/index.js';
import type { Recipe } from '../core/recipe.js';
import { asciiFold, wrapText } from '../core/text-util.js';
import { TARGET_MAJOR } from '../core/target.js';

export const EXPLAIN_SCHEMA = 'nexus.explain/1' as const;
export { TARGET_MAJOR };
export const FIRST_SUPPORTED_MAJOR = 14;

export interface HopRow {
  index: number;
  from: number;
  to: number;
  /** The Node majors this hop passes (from, to]. */
  majors: number[];
  /** Detect rules whose sinceMajor falls in (from, to]. */
  detectRules: string[];
  /** SAFE recipes whose appliesTo falls in (from, to], bankingSensitive ones excluded (they need a domain-owner decision). */
  recipes: string[];
  /** Recipes that apply on this hop but are bankingSensitive and therefore never part of an automatic hop. */
  heldBack: string[];
}

export interface HopTable {
  from: number;
  to: number;
  hops: HopRow[];
  /** Rules whose sinceMajor is at or before the starting major: already in force, shown with the first hop. */
  alreadyInForce: string[];
}

/** The even majors above `from`, ending at 24 (14 gives 16 18 20 22 24; 22 and 23 give 24; 17 gives 18 20 22 24). */
export function hopEnds(from: number): number[] {
  return [16, 18, 20, 22, 24].filter((e) => e > from);
}

/** Pure: the hop table for a start major, computed from the given rules and recipes. */
export function hopTableFor(from: number, rules: readonly Pick<RuleMeta, 'id' | 'sinceMajor'>[], recipes: readonly Pick<Recipe, 'id' | 'appliesTo' | 'bankingSensitive'>[]): HopTable {
  const hops: HopRow[] = [];
  let prev = from;
  for (const end of hopEnds(from)) {
    const majors: number[] = [];
    for (let m = prev + 1; m <= end; m++) majors.push(m);
    const inHop = (n: number): boolean => n > prev && n <= end;
    hops.push({
      index: hops.length + 1, from: prev, to: end, majors,
      detectRules: rules.filter((r) => inHop(r.sinceMajor)).map((r) => r.id).sort(),
      recipes: recipes.filter((r) => inHop(r.appliesTo) && !r.bankingSensitive).map((r) => r.id).sort(),
      heldBack: recipes.filter((r) => inHop(r.appliesTo) && r.bankingSensitive).map((r) => r.id).sort(),
    });
    prev = end;
  }
  return { from, to: TARGET_MAJOR, hops, alreadyInForce: rules.filter((r) => r.sinceMajor <= from).map((r) => r.id).sort() };
}

export interface ExplainOptions { topic?: string; from?: string; format?: string }

type Found =
  | { kind: 'error'; id: string }
  | { kind: 'unproven'; id: string }
  | { kind: 'rule'; id: string }
  | { kind: 'recipe'; id: string }
  | { kind: 'path' };

/** Lenient normal form: `nx-e204` and `E204` both mean NX-E204. */
export function normaliseTopic(raw: string): string {
  const t = raw.trim();
  if (/^nx-[a-z]\d{3}$/i.test(t)) return t.toUpperCase();
  if (/^[ewiru]\d{3}$/i.test(t)) return 'NX-' + t.toUpperCase();
  return t;
}

function allTopics(): string[] {
  return ['path', ...CATALOGUE.map((c) => c.code), ...UNPROVEN_REASONS.map((u) => u.code), ...ALL_RULES.map((r) => r.id), ...RECIPES.map((r) => r.id)];
}

function find(topic: string): Found | undefined {
  if (topic === 'path') return { kind: 'path' };
  if (entryFor(topic)) return { kind: 'error', id: topic };
  if (unprovenFor(topic)) return { kind: 'unproven', id: topic };
  if (ALL_RULES.some((r) => r.id === topic)) return { kind: 'rule', id: topic };
  if (RECIPES.some((r) => r.id === topic)) return { kind: 'recipe', id: topic };
  return undefined;
}

function distance(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return dp[b.length];
}

/** Up to three topics close to the typed one (case-insensitive edit distance of 3 or less, or a substring either way). */
export function closeMatches(raw: string): string[] {
  const t = raw.trim().toLowerCase();
  if (t.length === 0) return [];
  return allTopics()
    .map((c) => ({ c, d: distance(t, c.toLowerCase()), sub: c.toLowerCase().includes(t) || (t.length >= 4 && t.includes(c.toLowerCase())) }))
    .filter((x) => x.sub || x.d <= 3)
    .sort((a, b) => (a.sub === b.sub ? a.d - b.d : a.sub ? -1 : 1) || a.c.localeCompare(b.c))
    .slice(0, 3)
    .map((x) => x.c);
}

export interface ExplainResult {
  schema: typeof EXPLAIN_SCHEMA;
  kind: Found['kind'];
  id: string;
  title: string;
  [key: string]: unknown;
}

function pathResult(fromRaw: string | undefined): ExplainResult {
  if (fromRaw === undefined) throw new RefusalLike('NX-E110', 'explain path needs --from <major>, for example nexus explain path --from 14.');
  if (!/^\d{1,3}$/.test(fromRaw)) throw new RefusalLike('NX-E110', '--from must be an integer, for example 14.');
  const from = Number(fromRaw);
  if (from < FIRST_SUPPORTED_MAJOR || from > TARGET_MAJOR) throw new RefusalLike('NX-E303', `Node ${from} is outside the supported range ${FIRST_SUPPORTED_MAJOR} to ${TARGET_MAJOR}.`);
  const table = hopTableFor(from, ALL_RULES, RECIPES);
  return {
    schema: EXPLAIN_SCHEMA, kind: 'path', id: `path --from ${from}`,
    title: from === TARGET_MAJOR ? `Already on Node ${TARGET_MAJOR}: no hops` : `Upgrade path from Node ${from} to Node ${TARGET_MAJOR}`,
    ...table, rulesCount: ALL_RULES.length, recipesCount: RECIPES.length,
    note: 'Computed from the detect rules (sinceMajor) and the recipes (appliesTo) of this NEXUS build. A hop that lists no recipe has no automatic edits: detect and the other stages still run.',
  };
}

/** Internal: carries a catalogue code to the handler without a dependency on the exception class shape. */
class RefusalLike extends Error {
  constructor(readonly code: string, readonly detail: string) { super(detail); }
}

/** Pure lookup: the structured answer for a topic, or undefined for an unknown topic. Throws only for a malformed `path` request. */
export function explain(topicRaw: string, opts: { from?: string } = {}): ExplainResult | undefined {
  const topic = normaliseTopic(topicRaw);
  const f = find(topic);
  if (!f) return undefined;
  switch (f.kind) {
    case 'path': return pathResult(opts.from);
    case 'error': {
      const en = entryFor(f.id)!;
      return { schema: EXPLAIN_SCHEMA, kind: 'error', id: en.code, title: en.title, why: en.why, fix: en.fix, exit: en.exit, commands: en.commands, ...(en.more ? { more: en.more } : {}) };
    }
    case 'unproven': {
      const u = unprovenFor(f.id)!;
      return { schema: EXPLAIN_SCHEMA, kind: 'unproven', id: u.code, title: u.title, reason: u.reason, why: u.why, fix: u.fix, meaning: 'NEXUS cannot see what this line really does, so it neither changes it nor clears it. A run with such a site is never CLEAN.' };
    }
    case 'rule': {
      const r = ALL_RULES.find((x) => x.id === f.id)!;
      return { schema: EXPLAIN_SCHEMA, kind: 'rule', id: r.id, title: `Detect rule ${r.id}`, severity: r.severity, sinceMajor: r.sinceMajor, confidence: r.confidence, message: r.message, source: r.source, limitations: r.limitations };
    }
    case 'recipe': {
      const r = RECIPES.find((x) => x.id === f.id)!;
      const related = ALL_RULES.filter((x) => x.message.includes(r.id)).map((x) => x.id);
      return { schema: EXPLAIN_SCHEMA, kind: 'recipe', id: r.id, title: `Recipe ${r.id}`, description: r.description, appliesTo: r.appliesTo, risk: r.risk, bankingSensitive: r.bankingSensitive, relatedRules: related };
    }
  }
}

function field(label: string, value: string, out: string[]): void {
  out.push(...wrapText(value, 78, '           ', `${(label + ':').padEnd(11)}`));
}

/** The plain-text view of an answer: ASCII, at most 80 columns, one fact per line, status words not symbols. */
export function renderExplainText(r: ExplainResult): string {
  const out: string[] = [];
  const s = (k: string): string => String(r[k] ?? '');
  switch (r.kind) {
    case 'error':
      out.push(`${r.id}  ${r.title}`);
      field('Why', s('why'), out);
      if (r.more) field('More', s('more'), out);
      field('Fix', s('fix'), out);
      field('Exit code', String(r.exit), out);
      field('Printed by', (r.commands as string[]).join(', '), out);
      break;
    case 'unproven':
      out.push(`${r.id}  ${r.title}`);
      field('Why', s('why'), out);
      field('Meaning', s('meaning'), out);
      field('Fix', s('fix'), out);
      break;
    case 'rule':
      out.push(`${r.id}  detect rule`);
      field('Severity', s('severity'), out);
      field('Since', `Node ${s('sinceMajor')}`, out);
      field('Confidence', s('confidence') + ' (SAFE: proven by the code shape; REVIEW: a person must check; UNPROVEN: NEXUS cannot tell)', out);
      field('What', s('message'), out);
      field('Source', s('source'), out);
      for (const l of r.limitations as string[]) field('Limit', l, out);
      break;
    case 'recipe':
      out.push(`${r.id}  recipe`);
      field('What', s('description'), out);
      field('Applies', `Node ${s('appliesTo')} and later (the Node major in which the old API was deprecated or removed)`, out);
      field('Risk', s('risk'), out);
      field('Banking', r.bankingSensitive ? 'sensitive: needs a domain-owner decision, never part of an automatic hop' : 'not flagged as banking-sensitive', out);
      if ((r.relatedRules as string[]).length > 0) field('Rules', (r.relatedRules as string[]).join(', '), out);
      break;
    case 'path': {
      const hops = r.hops as HopRow[];
      out.push(String(r.title));
      if (hops.length === 0) { out.push('Nothing to do.'); break; }
      for (const h of hops) {
        out.push('');
        out.push(`Hop ${h.index}: Node ${h.from} to ${h.to}  (passes ${h.majors.join(', ')})`);
        field('Rules', h.detectRules.length > 0 ? `${h.detectRules.length}: ${h.detectRules.join(' ')}` : 'none start here', out);
        field('Recipes', h.recipes.length > 0 ? h.recipes.join(', ') : 'none: no automatic edits for this hop', out);
        if (h.heldBack.length > 0) field('Held back', `${h.heldBack.join(', ')} (banking-sensitive)`, out);
      }
      const already = r.alreadyInForce as string[];
      out.push('');
      field('In force', already.length > 0 ? `${already.length} rule(s) already apply at Node ${r.from}: ${already.join(' ')}` : 'no rule starts at or before the start version', out);
      out.push('');
      out.push(...wrapText(String(r.note), 78));
      break;
    }
  }
  return asciiFold(out.join('\n')) + '\n';
}

/** The handler: CommandResult for `nexus explain <topic> [--from <major>] [--format text|json]`. */
export function runExplain(opts: ExplainOptions): CommandResult {
  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json') return { exitCode: 2, stderr: formatRefusal('NX-E110', '--format must be text or json').split('\n') };
  if (opts.topic === undefined || opts.topic.trim() === '') return { exitCode: 2, stderr: formatRefusal('NX-E112', 'explain needs a topic, for example nexus explain NX-E204', 'Run nexus explain path --from 14, or nexus explain with a code, rule id or recipe id.').split('\n') };
  let result: ExplainResult | undefined;
  try {
    result = explain(opts.topic, { from: opts.from });
  } catch (e) {
    if (e instanceof RefusalLike) return { exitCode: 2, stderr: formatRefusal(e.code, e.detail).split('\n') };
    throw e;
  }
  if (!result) {
    const close = closeMatches(opts.topic);
    const lines = formatRefusal('NX-E110', 'NEXUS does not know that topic.', close.length > 0 ? `Did you mean ${close.join(', ')}?` : 'Run nexus explain path --from 14, or use an NX- code, a rule id or a recipe id.').split('\n');
    return { exitCode: 2, stderr: lines };
  }
  return format === 'json' ? { exitCode: 0, stdout: result } : { exitCode: 0, stdoutText: renderExplainText(result) };
}
