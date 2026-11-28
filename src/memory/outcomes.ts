import { checkLabel, DEFAULT_MAX_LABEL } from './labels.js';
import { isName, isApprovalRef } from '../core/roles.js';
import { TARGET_MAJOR } from '../core/target.js';

/**
 * `outcomes.json`, the input of `nexus learn` (T45, SPEC 5.4). A whitelist: any other key is UNKNOWN_FIELD (the key NAME is reported, never its value).
 * A key called `tier` with a value other than "observed-internally" is TIER_FORBIDDEN. A bad label is LABEL_REJECTED. Anything else is SCHEMA.
 * Used by `learn` and by the fleet's DOD-08 ("outcomes recorded").
 */

export const OUTCOME_KINDS = ['fixed-by-recipe', 'fixed-manually', 'accepted-risk', 'not-applicable'] as const;
export const FIX_CATEGORIES = ['replace-api', 'replace-package', 'config-change', 'code-restructure', 'other'] as const;
export const DEPENDENCY_OUTCOMES = ['upgraded', 'unchanged', 'removed', 'replaced'] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];
export type FixCategory = (typeof FIX_CATEGORIES)[number];
export type DependencyOutcome = (typeof DEPENDENCY_OUTCOMES)[number];

export interface OutcomeItem {
  migId: string;
  ruleId: string;
  outcome: OutcomeKind;
  recipeId: string | null;
  fixCategory: FixCategory;
  label: string;
  durationMinutes: number | null;
  approvedBy: string | null;
}
export interface DependencyItem { package: string; from: string; to: string; outcome: DependencyOutcome; testsPassedOnTarget: boolean }
export interface Outcomes {
  schema: 1;
  kind: 'nexus-outcomes';
  service: string;
  fromMajor: number;
  toMajor: 24;
  outcomes: OutcomeItem[];
  dependencies: DependencyItem[];
  effort: { startedAt: string; finishedAt: string; engineerDays: number } | null;
  certification: { ledgerHeadSha256: string; certifiedBy: string; approvalRef: string };
}

export type OutcomeProblemCode = 'UNKNOWN_FIELD' | 'TIER_FORBIDDEN' | 'LABEL_REJECTED' | 'SCHEMA' | 'DUPLICATE_ID';
export interface OutcomeProblem { code: OutcomeProblemCode; path: string; message: string }

const SERVICE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MIG_RE = /^MIG-[0-9]{3,}$/;
const RULE_RE = /^NX-[A-Z0-9-]{1,20}$/;
const RECIPE_RE = /^[a-z0-9._-]{1,60}$/;
const PACKAGE_RE = /^(@[a-z0-9][a-z0-9._-]{0,213}\/)?[a-z0-9][a-z0-9._-]{0,213}$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const safeKey = (k: string): string => (/^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>');

class Checker {
  readonly problems: OutcomeProblem[] = [];
  add(code: OutcomeProblemCode, path: string, message: string): void { this.problems.push({ code, path, message }); }
  keys(obj: Record<string, unknown>, allowed: readonly string[], path: string): void {
    for (const k of Object.keys(obj)) {
      if (allowed.includes(k)) continue;
      if (k === 'tier' && obj[k] !== 'observed-internally') this.add('TIER_FORBIDDEN', `${path}${path === '' ? '' : '.'}tier`, 'only the tier observed-internally exists');
      else this.add('UNKNOWN_FIELD', `${path}${path === '' ? '' : '.'}${safeKey(k)}`, 'this key is not allowed in outcomes.json');
    }
  }
}

/** Validates the parsed outcomes document. `maxLabel` comes from memory.json (default 80). */
export function validateOutcomes(raw: unknown, opts: { maxLabel?: number } = {}): { ok: true; outcomes: Outcomes; problems: [] } | { ok: false; problems: OutcomeProblem[] } {
  const c = new Checker();
  const maxLabel = opts.maxLabel ?? DEFAULT_MAX_LABEL;
  if (!isObj(raw)) return { ok: false, problems: [{ code: 'SCHEMA', path: '$', message: 'outcomes.json must be a JSON object' }] };
  c.keys(raw, ['schema', 'kind', 'service', 'fromMajor', 'toMajor', 'outcomes', 'dependencies', 'effort', 'certification'], '');
  if (raw.schema !== 1) c.add('SCHEMA', 'schema', 'must be 1');
  if (raw.kind !== 'nexus-outcomes') c.add('SCHEMA', 'kind', 'must be nexus-outcomes');
  if (typeof raw.service !== 'string' || !SERVICE_RE.test(raw.service)) c.add('SCHEMA', 'service', 'must be a service name (lower case letters, digits, . _ -)');
  if (!Number.isInteger(raw.fromMajor) || (raw.fromMajor as number) < 14 || (raw.fromMajor as number) > 23) c.add('SCHEMA', 'fromMajor', 'must be an integer from 14 to 23');
  if (raw.toMajor !== TARGET_MAJOR) c.add('SCHEMA', 'toMajor', `must be ${TARGET_MAJOR}`);

  const outcomes: OutcomeItem[] = [];
  if (!Array.isArray(raw.outcomes)) c.add('SCHEMA', 'outcomes', 'must be a list');
  else {
    const seen = new Set<string>();
    raw.outcomes.forEach((o, i) => {
      const p = `outcomes[${i}]`;
      if (!isObj(o)) { c.add('SCHEMA', p, 'must be an object'); return; }
      c.keys(o, ['migId', 'ruleId', 'outcome', 'recipeId', 'fixCategory', 'label', 'durationMinutes', 'approvedBy'], p);
      if (typeof o.migId !== 'string' || !MIG_RE.test(o.migId)) c.add('SCHEMA', `${p}.migId`, 'must look like MIG-001');
      else if (seen.has(o.migId)) c.add('DUPLICATE_ID', `${p}.migId`, 'duplicate migId');
      else seen.add(o.migId);
      if (typeof o.ruleId !== 'string' || !RULE_RE.test(o.ruleId)) c.add('SCHEMA', `${p}.ruleId`, 'must look like NX-R003');
      if (!OUTCOME_KINDS.includes(o.outcome as OutcomeKind)) c.add('SCHEMA', `${p}.outcome`, `must be one of ${OUTCOME_KINDS.join(', ')}`);
      if (o.recipeId !== null && o.recipeId !== undefined && (typeof o.recipeId !== 'string' || !RECIPE_RE.test(o.recipeId))) c.add('SCHEMA', `${p}.recipeId`, 'must be a recipe id or null');
      if (!FIX_CATEGORIES.includes(o.fixCategory as FixCategory)) c.add('SCHEMA', `${p}.fixCategory`, `must be one of ${FIX_CATEGORIES.join(', ')}`);
      const lp = checkLabel(o.label, maxLabel);
      if (lp !== null) c.add('LABEL_REJECTED', `${p}.label`, `the label is not acceptable (${lp.toLowerCase().replace('_', ' ')})`);
      if (o.durationMinutes !== undefined && o.durationMinutes !== null && (!Number.isInteger(o.durationMinutes) || (o.durationMinutes as number) < 0)) c.add('SCHEMA', `${p}.durationMinutes`, 'must be a non-negative integer');
      if (o.approvedBy !== undefined && o.approvedBy !== null && !isName(o.approvedBy)) c.add('SCHEMA', `${p}.approvedBy`, 'must be a name');
      outcomes.push({
        migId: String(o.migId), ruleId: String(o.ruleId), outcome: o.outcome as OutcomeKind, recipeId: typeof o.recipeId === 'string' ? o.recipeId : null,
        fixCategory: o.fixCategory as FixCategory, label: String(o.label), durationMinutes: typeof o.durationMinutes === 'number' ? o.durationMinutes : null,
        approvedBy: typeof o.approvedBy === 'string' ? o.approvedBy : null,
      });
    });
  }

  const dependencies: DependencyItem[] = [];
  if (raw.dependencies !== undefined) {
    if (!Array.isArray(raw.dependencies)) c.add('SCHEMA', 'dependencies', 'must be a list');
    else raw.dependencies.forEach((d, i) => {
      const p = `dependencies[${i}]`;
      if (!isObj(d)) { c.add('SCHEMA', p, 'must be an object'); return; }
      c.keys(d, ['package', 'from', 'to', 'outcome', 'testsPassedOnTarget'], p);
      if (typeof d.package !== 'string' || !PACKAGE_RE.test(d.package)) c.add('SCHEMA', `${p}.package`, 'must be an npm package name');
      if (typeof d.from !== 'string' || !VERSION_RE.test(d.from)) c.add('SCHEMA', `${p}.from`, 'must be a version');
      if (typeof d.to !== 'string' || !VERSION_RE.test(d.to)) c.add('SCHEMA', `${p}.to`, 'must be a version');
      if (!DEPENDENCY_OUTCOMES.includes(d.outcome as DependencyOutcome)) c.add('SCHEMA', `${p}.outcome`, `must be one of ${DEPENDENCY_OUTCOMES.join(', ')}`);
      if (typeof d.testsPassedOnTarget !== 'boolean') c.add('SCHEMA', `${p}.testsPassedOnTarget`, 'must be true or false');
      dependencies.push({ package: String(d.package), from: String(d.from), to: String(d.to), outcome: d.outcome as DependencyOutcome, testsPassedOnTarget: d.testsPassedOnTarget === true });
    });
  }

  let effort: Outcomes['effort'] = null;
  if (raw.effort !== undefined) {
    if (!isObj(raw.effort)) c.add('SCHEMA', 'effort', 'must be an object');
    else {
      const e = raw.effort;
      c.keys(e, ['startedAt', 'finishedAt', 'engineerDays'], 'effort');
      const okInstant = (v: unknown): v is string => typeof v === 'string' && INSTANT_RE.test(v) && !Number.isNaN(Date.parse(v));
      if (!okInstant(e.startedAt)) c.add('SCHEMA', 'effort.startedAt', 'must be an ISO-8601 instant');
      if (!okInstant(e.finishedAt)) c.add('SCHEMA', 'effort.finishedAt', 'must be an ISO-8601 instant');
      if (typeof e.engineerDays !== 'number' || !Number.isFinite(e.engineerDays) || e.engineerDays <= 0 || e.engineerDays > 10000) c.add('SCHEMA', 'effort.engineerDays', 'must be a positive number');
      effort = { startedAt: String(e.startedAt), finishedAt: String(e.finishedAt), engineerDays: typeof e.engineerDays === 'number' ? e.engineerDays : 0 };
    }
  }

  let certification: Outcomes['certification'] = { ledgerHeadSha256: '', certifiedBy: '', approvalRef: '' };
  if (!isObj(raw.certification)) c.add('SCHEMA', 'certification', 'is required');
  else {
    const k = raw.certification;
    c.keys(k, ['ledgerHeadSha256', 'certifiedBy', 'approvalRef'], 'certification');
    if (typeof k.ledgerHeadSha256 !== 'string' || !HEX64.test(k.ledgerHeadSha256)) c.add('SCHEMA', 'certification.ledgerHeadSha256', 'must be 64 lower-case hex characters');
    if (!isName(k.certifiedBy)) c.add('SCHEMA', 'certification.certifiedBy', 'must be a name');
    if (!isApprovalRef(k.approvalRef)) c.add('SCHEMA', 'certification.approvalRef', 'must be an approval reference');
    certification = { ledgerHeadSha256: String(k.ledgerHeadSha256), certifiedBy: String(k.certifiedBy), approvalRef: String(k.approvalRef) };
  }

  if (c.problems.length > 0) return { ok: false, problems: c.problems };
  return {
    ok: true,
    problems: [],
    outcomes: {
      schema: 1, kind: 'nexus-outcomes', service: raw.service as string, fromMajor: raw.fromMajor as number, toMajor: 24,
      outcomes, dependencies, effort, certification,
    },
  };
}

/** The refusal code for a list of problems: UNKNOWN_FIELD and TIER_FORBIDDEN first (they name a forbidden shape), then LABEL_REJECTED, then the rest. */
export function primaryProblemCode(problems: readonly OutcomeProblem[]): OutcomeProblemCode {
  for (const code of ['TIER_FORBIDDEN', 'UNKNOWN_FIELD', 'LABEL_REJECTED', 'DUPLICATE_ID', 'SCHEMA'] as const) if (problems.some((p) => p.code === code)) return code;
  return 'SCHEMA';
}

export const PLACEHOLDER_HEAD = 'f'.repeat(64);
