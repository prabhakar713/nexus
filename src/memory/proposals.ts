import { isApprovalRef } from '../core/roles.js';
import { checkLabel, DEFAULT_MAX_LABEL } from './labels.js';
import { FIX_CATEGORIES, type FixCategory } from './outcomes.js';
import { isInstant, PROPOSAL_ID_RE, type OutcomeFact, type SchemaProblem } from './schema.js';

/**
 * Recipe proposals (T45, SPEC 5.2 G-M8 and 5.3): a record that says "several services fixed the same finding by hand: a developer may want to write a recipe".
 * A proposal is NEVER applied by NEXUS. It graduates only when a developer has written a recipe with its four tests and a human approved it in a pull request;
 * `memory link-proposal` then records the recipe id and the approval reference, and is refused while any of the four booleans is false.
 */

export const FOUR_TESTS = ['changesWhatItShould', 'leavesLookalikesAlone', 'secondRunChangesNothing', 'formattingOutsideTargetUntouched'] as const;
export type FourTests = Record<(typeof FOUR_TESTS)[number], boolean>;

export interface Proposal {
  id: string;
  type: 'recipe-proposal';
  status: 'proposed' | 'linked';
  ruleId: string;
  label: string;
  fixCategory: FixCategory;
  supportingServices: string[];
  supportingCount: number;
  firstSeenAt: string;
  proposedAt: string;
  bankingSensitive: boolean | null;
  neverAutoApplied: true;
  graduation: {
    requires: string[];
    fourRecipeTests: FourTests;
    recipeId: string | null;
    approvals: Array<{ approvalRef: string; at: string }>;
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const SERVICE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RECIPE_RE = /^[a-z0-9._-]{1,60}$/;

export function validateProposal(raw: unknown, maxLabel: number = DEFAULT_MAX_LABEL): { ok: true; proposal: Proposal } | { ok: false; problems: SchemaProblem[] } {
  const problems: SchemaProblem[] = [];
  const add = (code: SchemaProblem['code'], path: string, message: string): void => { problems.push({ code, path, message }); };
  if (!isObj(raw)) return { ok: false, problems: [{ code: 'SCHEMA', path: '$', message: 'a proposal must be an object' }] };
  const allowed = ['id', 'type', 'status', 'ruleId', 'label', 'fixCategory', 'supportingServices', 'supportingCount', 'firstSeenAt', 'proposedAt', 'bankingSensitive', 'neverAutoApplied', 'graduation'];
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) add('UNKNOWN_FIELD', /^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>', 'this key is not allowed');
  if (typeof raw.id !== 'string' || !PROPOSAL_ID_RE.test(raw.id)) add('SCHEMA', 'id', 'must look like RP-0001');
  if (raw.type !== 'recipe-proposal') add('SCHEMA', 'type', 'must be recipe-proposal');
  if (raw.status !== 'proposed' && raw.status !== 'linked') add('SCHEMA', 'status', 'must be proposed or linked');
  if (typeof raw.ruleId !== 'string' || !/^NX-[A-Z0-9-]{1,20}$/.test(raw.ruleId)) add('SCHEMA', 'ruleId', 'must look like NX-R003');
  if (checkLabel(raw.label, maxLabel) !== null) add('LABEL_REJECTED', 'label', 'the label is not acceptable');
  if (!FIX_CATEGORIES.includes(raw.fixCategory as FixCategory)) add('SCHEMA', 'fixCategory', 'must be a fix category');
  if (!Array.isArray(raw.supportingServices) || !raw.supportingServices.every((s) => typeof s === 'string' && SERVICE_ID_RE.test(s))) add('SCHEMA', 'supportingServices', 'must be a list of service ids');
  if (!Number.isInteger(raw.supportingCount) || (Array.isArray(raw.supportingServices) && raw.supportingCount !== raw.supportingServices.length)) add('SCHEMA', 'supportingCount', 'must equal the number of supporting services');
  if (!isInstant(raw.firstSeenAt)) add('SCHEMA', 'firstSeenAt', 'must be an ISO instant');
  if (!isInstant(raw.proposedAt)) add('SCHEMA', 'proposedAt', 'must be an ISO instant');
  if (raw.bankingSensitive !== null && typeof raw.bankingSensitive !== 'boolean') add('SCHEMA', 'bankingSensitive', 'must be null, true or false');
  if (raw.neverAutoApplied !== true) add('SCHEMA', 'neverAutoApplied', 'must be true');
  const g = raw.graduation;
  if (!isObj(g)) add('SCHEMA', 'graduation', 'must be an object');
  else {
    for (const k of Object.keys(g)) if (!['requires', 'fourRecipeTests', 'recipeId', 'approvals'].includes(k)) add('UNKNOWN_FIELD', `graduation.${/^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>'}`, 'this key is not allowed');
    if (!Array.isArray(g.requires) || !g.requires.every((s) => typeof s === 'string' && /^[a-z0-9-]{1,40}$/.test(s))) add('SCHEMA', 'graduation.requires', 'must be a list of tokens');
    if (!isObj(g.fourRecipeTests)) add('SCHEMA', 'graduation.fourRecipeTests', 'must be an object');
    else {
      for (const k of Object.keys(g.fourRecipeTests)) if (!(FOUR_TESTS as readonly string[]).includes(k)) add('UNKNOWN_FIELD', `graduation.fourRecipeTests.${/^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>'}`, 'this key is not allowed');
      for (const k of FOUR_TESTS) if (typeof g.fourRecipeTests[k] !== 'boolean') add('SCHEMA', `graduation.fourRecipeTests.${k}`, 'must be true or false');
    }
    if (g.recipeId !== null && (typeof g.recipeId !== 'string' || !RECIPE_RE.test(g.recipeId))) add('SCHEMA', 'graduation.recipeId', 'must be a recipe id or null');
    if (!Array.isArray(g.approvals)) add('SCHEMA', 'graduation.approvals', 'must be a list');
    else g.approvals.forEach((a, i) => {
      if (!isObj(a) || !isApprovalRef(a.approvalRef) || !isInstant(a.at)) add('SCHEMA', `graduation.approvals[${i}]`, 'must be {approvalRef, at}');
    });
  }
  if (raw.status === 'linked' && isObj(g) && g.recipeId === null) add('SCHEMA', 'graduation.recipeId', 'a linked proposal needs a recipe id');
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, proposal: raw as unknown as Proposal };
}

export function serializeProposal(p: Proposal): string {
  const ordered = {
    id: p.id, type: p.type, status: p.status, ruleId: p.ruleId, label: p.label, fixCategory: p.fixCategory,
    supportingServices: p.supportingServices, supportingCount: p.supportingCount, firstSeenAt: p.firstSeenAt, proposedAt: p.proposedAt,
    bankingSensitive: p.bankingSensitive, neverAutoApplied: p.neverAutoApplied,
    graduation: {
      requires: p.graduation.requires,
      fourRecipeTests: Object.fromEntries(FOUR_TESTS.map((k) => [k, p.graduation.fourRecipeTests[k]])),
      recipeId: p.graduation.recipeId,
      approvals: p.graduation.approvals.map((a) => ({ approvalRef: a.approvalRef, at: a.at })),
    },
  };
  return JSON.stringify(ordered, null, 2) + '\n';
}

export const proposalFile = (id: string): string => `proposals/${id}.json`;
export const nextProposalId = (existing: readonly string[]): string => {
  const max = existing.reduce((m, id) => Math.max(m, Number(id.slice(3)) || 0), 0);
  return `RP-${String(max + 1).padStart(4, '0')}`;
};

/** A fix category that a recipe could automate; only these (with fixed-manually) can produce a proposal (SPEC 5.6 step 7). */
export const PROPOSABLE: readonly FixCategory[] = ['replace-api', 'code-restructure'];

/** The finding-outcome facts that deserve a proposal and have none yet: same rule and label, fixed manually, no recipe, enough services. */
export function proposalCandidates(outcomes: readonly OutcomeFact[], existing: readonly Proposal[], threshold: number): OutcomeFact[] {
  return outcomes.filter((o) =>
    o.outcome === 'fixed-manually' && o.recipeId === null && PROPOSABLE.includes(o.fixCategory) && o.services.length >= threshold
    && !existing.some((p) => p.ruleId === o.ruleId && p.label === o.label));
}

export function proposalFor(fact: OutcomeFact, id: string, now: string): Proposal {
  return {
    id, type: 'recipe-proposal', status: 'proposed', ruleId: fact.ruleId, label: fact.label, fixCategory: fact.fixCategory,
    supportingServices: [...fact.services].sort(), supportingCount: fact.services.length, firstSeenAt: fact.observedAt, proposedAt: now,
    bankingSensitive: null, neverAutoApplied: true,
    graduation: {
      requires: ['four-recipe-tests', 'approval'],
      fourRecipeTests: { changesWhatItShould: false, leavesLookalikesAlone: false, secondRunChangesNothing: false, formattingOutsideTargetUntouched: false },
      recipeId: null,
      approvals: [],
    },
  };
}
