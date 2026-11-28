import path from 'node:path';
import semver from 'semver';
import { isInside } from '../core/inside.js';
import { TARGET_MAJOR } from '../core/target.js';
import { labelRejected } from '../fleet/prepare.js';
import { errorCode } from '../fleet/ports.js';
import { parseInstant, Refusal } from '../fleet/refusal.js';
import { round4 } from '../fleet/similarity.js';
import { isUsable } from './expiry.js';
import type { MemoryDeps } from './journal.js';
import { extractProfile, profileTokens, resolvedVersion, weightedJaccard, type ExtractedProfile } from './profile.js';
import { readStore, requireHealthy, type Store } from './store.js';
import type { DependencyFact, EffortFact, OutcomeFact, ProfileFact } from './schema.js';

/**
 * `nexus similar` and `nexus suggest` (T45, SPEC 5.7 and 5.8): READ-ONLY advice from trusted, unexpired facts. They write nothing (not in the memory folder, not in the service
 * directory), apply nothing, and label everything "observed-internally" with `verified: false` and `autoApply: false`.
 */

export const ADVICE_NOTICE = 'Suggestions from internal observations. Not verified by NEXUS. Nothing has been applied.';
export const BASIS = 'observed-internally' as const;

export interface AdviceArgs {
  dir: string;
  memory: string;
  from?: string | undefined;
  evidence?: string | undefined;
  now?: string | undefined;
}
export interface SimilarArgs extends AdviceArgs { top?: string | undefined; minSimilarity?: string | undefined }
export interface SuggestArgs extends AdviceArgs { scan?: boolean | undefined; minHistory?: string | undefined }

interface Prepared { store: Store; ts: string; nowMs: number; profile: ExtractedProfile; fromMajor: number; dir: string }

function parseInteger(v: string | undefined, flag: string, min: number, max: number, dflt: number): number {
  if (v === undefined) return dflt;
  if (!/^[0-9]{1,6}$/.test(v) || Number(v) < min || Number(v) > max) throw labelRejected(flag, `must be a whole number from ${min} to ${max}`);
  return Number(v);
}

function parseFraction(v: string | undefined, flag: string, dflt: number): number {
  if (v === undefined) return dflt;
  if (!/^(0(\.[0-9]{1,6})?|1(\.0{1,6})?)$/.test(v)) throw labelRejected(flag, 'must be a number from 0 to 1');
  return Number(v);
}

function fromMajorOf(args: AdviceArgs, profile: ExtractedProfile, deps: MemoryDeps): number {
  if (args.from !== undefined) return parseInteger(args.from, '--from', 4, 23, 0);
  if (args.evidence !== undefined) {
    try {
      const j: unknown = JSON.parse(deps.fs.readFileSync(path.join(path.resolve(args.evidence), 'baseline', 'baseline.json')).toString('utf8').replace(/^\uFEFF/, ''));
      const m = typeof j === 'object' && j !== null && !Array.isArray(j) ? (j as Record<string, unknown>).fromMajor : undefined;
      if (typeof m === 'number' && Number.isInteger(m) && m >= 4 && m <= 23) return m;
    } catch (e) {
      if (errorCode(e) !== 'ENOENT' && !(e instanceof SyntaxError)) throw e;
    }
  }
  if (profile.enginesMajor !== null) return profile.enginesMajor;
  throw new Refusal('FROM_MAJOR_REQUIRED', 'the Node.js major the service runs now is unknown: pass --from, or --evidence with baseline/baseline.json, or declare engines.node');
}

function prepare(args: AdviceArgs, deps: MemoryDeps): Prepared {
  const ts = parseInstant(args.now, '--now', deps.clock);
  const dir = path.resolve(args.dir);
  const memory = path.resolve(args.memory);
  if (isInside(dir, memory)) throw new Refusal('MEMORY_INSIDE_PROJECT', 'the memory folder must be outside the service directory');
  const store = readStore(memory, deps.fs);
  requireHealthy(store);
  const profile = extractProfile(dir, deps.fs);
  if (profile === null) throw new Refusal('NOT_A_NODE_PROJECT', 'the directory has no readable package.json');
  return { store, ts, nowMs: Date.parse(ts), profile, fromMajor: fromMajorOf(args, profile, deps), dir };
}

/* ----------------------------------------------- similar ----------------------------------------------- */

export interface SimilarItem { service: string; similarity: number; shared: string[]; basis: typeof BASIS; verified: false }

function similarServices(p: Prepared, minSimilarity: number): SimilarItem[] {
  const policy = p.store.config.policy;
  const mine = profileTokens(p.fromMajor, p.profile.facts);
  const latest = new Map<string, ProfileFact>();
  for (const f of p.store.facts) {
    if (f.type !== 'service-profile' || !isUsable(f, p.nowMs, policy)) continue;
    const cur = latest.get(f.service);
    if (cur === undefined || Date.parse(f.observedAt) > Date.parse(cur.observedAt)) latest.set(f.service, f);
  }
  const rows: Array<SimilarItem & { raw: number }> = [];
  for (const f of latest.values()) {
    const s = weightedJaccard(mine, profileTokens(f.facts.fromMajor, f.facts));
    if (s.value > minSimilarity) rows.push({ service: f.service, similarity: round4(s.value), shared: s.shared, basis: BASIS, verified: false, raw: s.value });
  }
  rows.sort((a, b) => b.raw - a.raw || (a.service < b.service ? -1 : a.service > b.service ? 1 : 0));
  return rows.map(({ raw: _raw, ...item }) => item);
}

export interface SimilarDoc {
  schema: 1; kind: 'nexus-similar'; notice: string; now: string; fromMajor: number;
  profile: { frameworks: string[]; packageManager: string | null; dependencyCount: number };
  items: SimilarItem[];
}

export function similarDocument(args: SimilarArgs, deps: MemoryDeps): SimilarDoc {
  const top = parseInteger(args.top, '--top', 1, 1000, 3);
  const min = parseFraction(args.minSimilarity, '--min-similarity', 0.05);
  const p = prepare(args, deps);
  return {
    schema: 1, kind: 'nexus-similar', notice: ADVICE_NOTICE, now: p.ts, fromMajor: p.fromMajor,
    profile: { frameworks: p.profile.facts.frameworks, packageManager: p.profile.facts.packageManager, dependencyCount: Object.keys(p.profile.facts.dependencies).length },
    items: similarServices(p, min).slice(0, top),
  };
}

/* ----------------------------------------------- suggest ----------------------------------------------- */

export interface DependencySuggestion {
  package: string; version: string; suggestion: DependencyFact['observation']; upgradeTo: string | null; confirmations: number;
  factId: string; scope: { nodeFrom: number[]; nodeTo: 24 }; basis: typeof BASIS; verified: false; autoApply: false;
}
export interface FindingSuggestion {
  ruleId: string; file: string; line: number;
  precedent: { outcome: string; fixCategory: string; recipeId: string | null; services: number; factId: string };
  basis: typeof BASIS; verified: false; autoApply: false;
}
export type EffortSuggestion =
  | { n: number; basis: 'similar-services'; verified: false; min: number; median: number; max: number }
  | { n: number; basis: 'similar-services'; verified: false; engineerDays: null; reason: 'INSUFFICIENT_HISTORY'; minHistory: number };

export interface SuggestDoc {
  schema: 1; kind: 'nexus-suggest'; notice: string; now: string; fromMajor: number; scanned: boolean;
  dependencies: DependencySuggestion[]; findings: FindingSuggestion[]; effort: EffortSuggestion;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export async function suggestDocument(args: SuggestArgs, deps: MemoryDeps): Promise<SuggestDoc> {
  const minHistory = parseInteger(args.minHistory, '--min-history', 1, 1000, 3);
  const p = prepare(args, deps);
  const policy = p.store.config.policy;
  const usable = p.store.facts.filter((f) => isUsable(f, p.nowMs, policy));

  const dependencies: DependencySuggestion[] = [];
  for (const f of usable) {
    if (f.type !== 'dependency-observation' || f.scope.nodeTo !== TARGET_MAJOR || !f.scope.nodeFrom.includes(p.fromMajor)) continue;
    const version = resolvedVersion(p.profile, f.package);
    if (version === null) continue;
    let inRange = false;
    try { inRange = semver.satisfies(version, f.versionRange, { includePrerelease: true }); } catch { inRange = false; }
    if (!inRange) continue;
    dependencies.push({
      package: f.package, version, suggestion: f.observation, upgradeTo: f.upgradeTo, confirmations: new Set(f.confirmations.map((c) => c.service)).size,
      factId: f.id, scope: { nodeFrom: [...f.scope.nodeFrom], nodeTo: TARGET_MAJOR }, basis: BASIS, verified: false, autoApply: false,
    });
  }
  dependencies.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0) || (a.factId < b.factId ? -1 : 1));

  const findings: FindingSuggestion[] = [];
  if (args.scan === true) {
    const byRule = new Map<string, OutcomeFact>();
    for (const f of usable) {
      if (f.type !== 'finding-outcome' || f.scope.nodeTo !== TARGET_MAJOR || !f.scope.nodeFrom.includes(p.fromMajor)) continue;
      const cur = byRule.get(f.ruleId);
      if (cur === undefined || f.services.length > cur.services.length || (f.services.length === cur.services.length && f.id < cur.id)) byRule.set(f.ruleId, f);
    }
    const report = await deps.detect(p.dir);
    for (const d of report.findings) {
      const f = byRule.get(d.ruleId);
      if (f === undefined) continue;
      findings.push({
        ruleId: d.ruleId, file: d.file, line: d.line,
        precedent: { outcome: f.outcome, fixCategory: f.fixCategory, recipeId: f.recipeId, services: new Set(f.services).size, factId: f.id },
        basis: BASIS, verified: false, autoApply: false,
      });
    }
    findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.ruleId < b.ruleId ? -1 : 1));
  }

  const similar = new Set(similarServices(p, 0.05).map((s) => s.service));
  const days: number[] = [];
  for (const f of usable) {
    if (f.type !== 'effort') continue;
    const e: EffortFact = f;
    if (similar.has(e.service) && Math.abs(e.fromMajor - p.fromMajor) <= 2) days.push(e.engineerDays);
  }
  const effort: EffortSuggestion = days.length >= minHistory
    ? { n: days.length, basis: 'similar-services', verified: false, min: Math.min(...days), median: median(days), max: Math.max(...days) }
    : { n: days.length, basis: 'similar-services', verified: false, engineerDays: null, reason: 'INSUFFICIENT_HISTORY', minHistory };

  return { schema: 1, kind: 'nexus-suggest', notice: ADVICE_NOTICE, now: p.ts, fromMajor: p.fromMajor, scanned: args.scan === true, dependencies, findings, effort };
}

/* --------------------------------------------- text output --------------------------------------------- */

export function similarText(d: SimilarDoc): string {
  const lines = [d.notice, '', `Node.js major in use: ${d.fromMajor}`];
  if (d.items.length === 0) lines.push('No similar services in the memory.');
  for (const i of d.items) lines.push(`${i.service}  similarity ${i.similarity.toFixed(4)}  shared: ${i.shared.join(', ')}`);
  return lines.join('\n') + '\n';
}

export function suggestText(d: SuggestDoc): string {
  const lines = [d.notice, '', `Node.js major in use: ${d.fromMajor}`, '', 'Dependencies:'];
  if (d.dependencies.length === 0) lines.push('  none');
  for (const s of d.dependencies) lines.push(`  ${s.package} ${s.version}: ${s.suggestion}${s.upgradeTo !== null ? ` ${s.upgradeTo}` : ''} (${s.confirmations} confirmations)`);
  lines.push('', 'Findings:');
  if (!d.scanned) lines.push('  not scanned (use --scan)');
  else if (d.findings.length === 0) lines.push('  none');
  for (const f of d.findings) lines.push(`  ${f.ruleId} ${f.file}:${f.line}: seen in ${f.precedent.services} services as ${f.precedent.outcome} (${f.precedent.fixCategory})`);
  lines.push('', 'Effort:');
  if ('min' in d.effort) lines.push(`  ${d.effort.n} similar services: min ${d.effort.min}, median ${d.effort.median}, max ${d.effort.max} engineer-days`);
  else lines.push(`  not enough history (${d.effort.n} of ${d.effort.minHistory} similar services)`);
  return lines.join('\n') + '\n';
}
