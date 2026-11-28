import semver from 'semver';
import { isApprovalRef, isName } from '../core/roles.js';
import { TARGET_MAJOR } from '../core/target.js';
import { containsCanary } from '../core/egress.js';
import { checkLabel, DEFAULT_MAX_LABEL } from './labels.js';
import { FIX_CATEGORIES, OUTCOME_KINDS, type FixCategory, type OutcomeKind } from './outcomes.js';

/**
 * The governed memory's data model (T45, SPEC 5.2 and 5.3): `memory.json`, the four fact types, their validation (whitelist: unknown keys, tier, labels) and their
 * canonical one-line form (sorted by id, a fixed key order per type: the order of fixtures/phase3/memory-store). A fact never holds source, paths, URLs,
 * host names, user names other than approvers, environment values or free text: every string is an id, a name, a version, a token or a label that passed checkLabel.
 */

export const TIER = 'observed-internally' as const;
export const FACT_TYPES = ['dependency-observation', 'finding-outcome', 'service-profile', 'effort'] as const;
export type FactType = (typeof FACT_TYPES)[number];
export type IdPrefix = 'DO' | 'OC' | 'PF' | 'EF';

export const FACT_KINDS: Record<FactType, { prefix: IdPrefix; file: string; expiryKey: 'dependency' | 'outcome' | 'profile' | 'effort' }> = {
  'dependency-observation': { prefix: 'DO', file: 'facts/deps.jsonl', expiryKey: 'dependency' },
  'finding-outcome': { prefix: 'OC', file: 'facts/outcomes.jsonl', expiryKey: 'outcome' },
  'service-profile': { prefix: 'PF', file: 'facts/profiles.jsonl', expiryKey: 'profile' },
  effort: { prefix: 'EF', file: 'facts/effort.jsonl', expiryKey: 'effort' },
};
export const PREFIX_TYPE: Record<IdPrefix, FactType> = { DO: 'dependency-observation', OC: 'finding-outcome', PF: 'service-profile', EF: 'effort' };
export const ID_RE = /^(DO|OC|PF|EF)-[0-9]{4,}$/;
export const PROPOSAL_ID_RE = /^RP-[0-9]{4,}$/;
export const MEMORY_FILE = 'memory.json';
export const JOURNAL_FILE = 'journal.jsonl';
export const JOURNAL_LOCK = 'journal.lock';

/* ------------------------------------------ memory.json ------------------------------------------ */

export interface MemoryPolicy {
  requiredConfirmations: number;
  expiryDays: { profile: number; outcome: number; dependency: number; effort: number };
  proposalThreshold: number;
  maxLabelLength: number;
  requireCertified: boolean;
  allowUncertified: boolean;
}
export interface MemoryConfig {
  schema: 1;
  synthetic?: true;
  createdAt: string;
  classification: 'internal';
  roles: { steward: string[]; 'service-owner': string[] };
  policy: MemoryPolicy;
}

export const DEFAULT_POLICY: MemoryPolicy = {
  requiredConfirmations: 2,
  expiryDays: { profile: 730, outcome: 365, dependency: 180, effort: 365 },
  proposalThreshold: 3,
  maxLabelLength: DEFAULT_MAX_LABEL,
  requireCertified: true,
  allowUncertified: false,
};

export interface SchemaProblem { code: 'UNKNOWN_FIELD' | 'TIER_FORBIDDEN' | 'LABEL_REJECTED' | 'SCHEMA'; path: string; message: string }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const safeKey = (k: string): string => (/^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '<key>');
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const isInstant = (v: unknown): v is string => typeof v === 'string' && INSTANT_RE.test(v) && !Number.isNaN(Date.parse(v));
const posInt = (v: unknown, max = 100000): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

class Problems {
  readonly list: SchemaProblem[] = [];
  add(code: SchemaProblem['code'], path: string, message: string): void { this.list.push({ code, path, message }); }
  keys(o: Record<string, unknown>, allowed: readonly string[], path: string): void {
    for (const k of Object.keys(o)) {
      if (allowed.includes(k)) continue;
      const p = path === '' ? safeKey(k) : `${path}.${safeKey(k)}`;
      if (k === 'tier' && o[k] !== TIER) this.add('TIER_FORBIDDEN', p, 'only the tier observed-internally exists');
      else this.add('UNKNOWN_FIELD', p, 'this key is not allowed');
    }
  }
}

function nameList(c: Problems, v: unknown, path: string): string[] {
  if (!Array.isArray(v) || !v.every((n) => isName(n))) { c.add('SCHEMA', path, 'must be a list of names'); return []; }
  return [...new Set(v as string[])];
}

export function parseMemoryConfig(text: string): { ok: true; config: MemoryConfig } | { ok: false; problems: SchemaProblem[] } {
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { ok: false, problems: [{ code: 'SCHEMA', path: '$', message: 'memory.json is not valid JSON' }] }; }
  const c = new Problems();
  if (!isObj(raw)) return { ok: false, problems: [{ code: 'SCHEMA', path: '$', message: 'memory.json must be an object' }] };
  c.keys(raw, ['schema', 'synthetic', 'createdAt', 'classification', 'roles', 'policy'], '');
  if (raw.schema !== 1) c.add('SCHEMA', 'schema', 'must be 1');
  if (raw.synthetic !== undefined && raw.synthetic !== true) c.add('SCHEMA', 'synthetic', 'must be true when present');
  if (!isInstant(raw.createdAt)) c.add('SCHEMA', 'createdAt', 'must be an ISO instant with milliseconds and Z');
  if (raw.classification !== 'internal') c.add('SCHEMA', 'classification', 'must be internal');
  const roles = { steward: [] as string[], 'service-owner': [] as string[] };
  if (!isObj(raw.roles)) c.add('SCHEMA', 'roles', 'must be an object');
  else {
    c.keys(raw.roles, ['steward', 'service-owner'], 'roles');
    roles.steward = nameList(c, raw.roles.steward, 'roles.steward');
    roles['service-owner'] = raw.roles['service-owner'] === undefined ? [] : nameList(c, raw.roles['service-owner'], 'roles.service-owner');
    if (roles.steward.length === 0 && Array.isArray(raw.roles.steward)) c.add('SCHEMA', 'roles.steward', 'needs at least one steward');
  }
  const policy: MemoryPolicy = { ...DEFAULT_POLICY, expiryDays: { ...DEFAULT_POLICY.expiryDays } };
  if (raw.policy !== undefined) {
    if (!isObj(raw.policy)) c.add('SCHEMA', 'policy', 'must be an object');
    else {
      const p = raw.policy;
      c.keys(p, ['requiredConfirmations', 'expiryDays', 'proposalThreshold', 'maxLabelLength', 'requireCertified', 'allowUncertified'], 'policy');
      if (p.requiredConfirmations !== undefined) { if (posInt(p.requiredConfirmations, 100)) policy.requiredConfirmations = p.requiredConfirmations; else c.add('SCHEMA', 'policy.requiredConfirmations', 'must be an integer from 1 to 100'); }
      if (p.proposalThreshold !== undefined) { if (posInt(p.proposalThreshold, 1000)) policy.proposalThreshold = p.proposalThreshold; else c.add('SCHEMA', 'policy.proposalThreshold', 'must be an integer from 1 to 1000'); }
      if (p.maxLabelLength !== undefined) { if (posInt(p.maxLabelLength, 80)) policy.maxLabelLength = p.maxLabelLength; else c.add('SCHEMA', 'policy.maxLabelLength', 'must be an integer from 1 to 80'); }
      for (const k of ['requireCertified', 'allowUncertified'] as const) {
        if (p[k] !== undefined) { if (typeof p[k] === 'boolean') policy[k] = p[k] as boolean; else c.add('SCHEMA', `policy.${k}`, 'must be true or false'); }
      }
      if (p.expiryDays !== undefined) {
        if (!isObj(p.expiryDays)) c.add('SCHEMA', 'policy.expiryDays', 'must be an object');
        else {
          c.keys(p.expiryDays, ['profile', 'outcome', 'dependency', 'effort'], 'policy.expiryDays');
          for (const k of ['profile', 'outcome', 'dependency', 'effort'] as const) {
            const v = p.expiryDays[k];
            if (v !== undefined) { if (posInt(v, 3650)) policy.expiryDays[k] = v; else c.add('SCHEMA', `policy.expiryDays.${k}`, 'must be an integer from 1 to 3650'); }
          }
        }
      }
    }
  }
  if (c.list.length > 0) return { ok: false, problems: c.list };
  const config: MemoryConfig = {
    schema: 1, ...(raw.synthetic === true ? { synthetic: true as const } : {}), createdAt: raw.createdAt as string, classification: 'internal', roles, policy,
  };
  return { ok: true, config };
}

/** The text written by `memory init` (and checked by tests): fixed key order, two-space indent, trailing newline. */
export function serializeMemoryConfig(config: MemoryConfig): string {
  const ordered = {
    schema: 1,
    ...(config.synthetic === true ? { synthetic: true } : {}),
    createdAt: config.createdAt,
    classification: config.classification,
    roles: { steward: config.roles.steward, 'service-owner': config.roles['service-owner'] },
    policy: {
      requiredConfirmations: config.policy.requiredConfirmations,
      expiryDays: { profile: config.policy.expiryDays.profile, outcome: config.policy.expiryDays.outcome, dependency: config.policy.expiryDays.dependency, effort: config.policy.expiryDays.effort },
      proposalThreshold: config.policy.proposalThreshold,
      maxLabelLength: config.policy.maxLabelLength,
      requireCertified: config.policy.requireCertified,
      allowUncertified: config.policy.allowUncertified,
    },
  };
  return JSON.stringify(ordered, null, 2) + '\n';
}

/* --------------------------------------------- facts --------------------------------------------- */

export interface OwnerSignoff { approver: string; approvalRef: string; at: string }
export interface Scope { nodeFrom: number[]; nodeTo: 24 }
export interface Confirmation { service: string; at: string }

interface FactBase {
  id: string;
  tier: typeof TIER;
  status: 'candidate' | 'trusted';
  trustedBy: 'confirmations' | 'owner-signoff' | null;
  ownerSignoff: OwnerSignoff | null;
  observedAt: string;
  expiresAt: string;
  uncertified?: true;
}
export interface DependencyFact extends FactBase {
  type: 'dependency-observation';
  package: string;
  versionRange: string;
  observation: 'needs-upgrade-to' | 'works-on-target';
  upgradeTo: string | null;
  scope: Scope;
  confirmations: Confirmation[];
}
export interface OutcomeFact extends FactBase {
  type: 'finding-outcome';
  ruleId: string;
  outcome: OutcomeKind;
  recipeId: string | null;
  fixCategory: FixCategory;
  label: string;
  scope: Scope;
  services: string[];
  count: number;
}
export interface ProfileFacts {
  fromMajor: number;
  frameworks: string[];
  packageManager: string | null;
  lockfileVersion: number | null;
  moduleType: 'commonjs' | 'module';
  hasTypescript: boolean;
  inventoryCounts: { 'http-route': number; 'message-consumer': number; 'scheduled-job': number } | null;
  dependencies: Record<string, string>;
}
export interface ProfileFact extends FactBase { type: 'service-profile'; service: string; facts: ProfileFacts }
export interface EffortFact extends FactBase { type: 'effort'; service: string; fromMajor: number; engineerDays: number; findingCount: number }
export type Fact = DependencyFact | OutcomeFact | ProfileFact | EffortFact;

export const PACKAGE_RE = /^(@[a-z0-9][a-z0-9._-]{0,213}\/)?[a-z0-9][a-z0-9._-]{0,213}$/;
const SERVICE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RULE_RE = /^NX-[A-Z0-9-]{1,20}$/;
const RECIPE_RE = /^[a-z0-9._-]{1,60}$/;
const TOKEN_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/-]{0,79}$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,64}$/;
const DEP_VERSION_RE = /^[0-9A-Za-z.^~<>=| *+-]{1,64}$/;
export const COMMON_END = ['tier', 'status', 'trustedBy', 'ownerSignoff', 'observedAt', 'expiresAt', 'uncertified'] as const;

function checkCommon(c: Problems, o: Record<string, unknown>): void {
  if (o.tier !== TIER) c.add(o.tier === undefined ? 'SCHEMA' : 'TIER_FORBIDDEN', 'tier', 'must be observed-internally');
  if (o.status !== 'candidate' && o.status !== 'trusted') c.add('SCHEMA', 'status', 'must be candidate or trusted (expired is derived at read time)');
  if (o.trustedBy !== null && o.trustedBy !== 'confirmations' && o.trustedBy !== 'owner-signoff') c.add('SCHEMA', 'trustedBy', 'must be confirmations, owner-signoff or null');
  if (o.ownerSignoff !== null) {
    if (!isObj(o.ownerSignoff)) c.add('SCHEMA', 'ownerSignoff', 'must be an object or null');
    else {
      c.keys(o.ownerSignoff, ['approver', 'approvalRef', 'at'], 'ownerSignoff');
      if (!isName(o.ownerSignoff.approver)) c.add('SCHEMA', 'ownerSignoff.approver', 'must be a name');
      if (!isApprovalRef(o.ownerSignoff.approvalRef)) c.add('SCHEMA', 'ownerSignoff.approvalRef', 'must be an approval reference');
      if (!isInstant(o.ownerSignoff.at)) c.add('SCHEMA', 'ownerSignoff.at', 'must be an ISO instant');
    }
  }
  if (!isInstant(o.observedAt)) c.add('SCHEMA', 'observedAt', 'must be an ISO instant with milliseconds and Z');
  if (!isInstant(o.expiresAt)) c.add('SCHEMA', 'expiresAt', 'must be an ISO instant with milliseconds and Z');
  if (o.uncertified !== undefined && o.uncertified !== true) c.add('SCHEMA', 'uncertified', 'must be true when present');
}

function checkScope(c: Problems, v: unknown, path: string): void {
  if (!isObj(v)) { c.add('SCHEMA', path, 'must be an object'); return; }
  c.keys(v, ['nodeFrom', 'nodeTo'], path);
  if (!Array.isArray(v.nodeFrom) || v.nodeFrom.length === 0 || !v.nodeFrom.every((n) => Number.isInteger(n) && n >= 4 && n <= 23)) c.add('SCHEMA', `${path}.nodeFrom`, `must be a non-empty list of Node.js majors below ${TARGET_MAJOR}`);
  if (v.nodeTo !== TARGET_MAJOR) c.add('SCHEMA', `${path}.nodeTo`, `must be ${TARGET_MAJOR}`);
}

/** Validates one parsed fact. `maxLabel` comes from memory.json. */
export function validateFact(raw: unknown, maxLabel: number = DEFAULT_MAX_LABEL): { ok: true; fact: Fact } | { ok: false; problems: SchemaProblem[] } {
  const c = new Problems();
  if (!isObj(raw)) return { ok: false, problems: [{ code: 'SCHEMA', path: '$', message: 'a fact must be an object' }] };
  const type = raw.type;
  if (typeof type !== 'string' || !(FACT_TYPES as readonly string[]).includes(type)) return { ok: false, problems: [{ code: 'SCHEMA', path: 'type', message: `must be one of ${FACT_TYPES.join(', ')}` }] };
  const t = type as FactType;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id) || PREFIX_TYPE[raw.id.slice(0, 2) as IdPrefix] !== t) c.add('SCHEMA', 'id', `must look like ${FACT_KINDS[t].prefix}-0001`);
  if (t === 'dependency-observation') {
    c.keys(raw, ['id', 'type', 'package', 'versionRange', 'observation', 'upgradeTo', 'scope', 'confirmations', ...COMMON_END], '');
    if (typeof raw.package !== 'string' || !PACKAGE_RE.test(raw.package)) c.add('SCHEMA', 'package', 'must be an npm package name');
    if (typeof raw.versionRange !== 'string' || !DEP_VERSION_RE.test(raw.versionRange) || semver.validRange(raw.versionRange) === null) c.add('SCHEMA', 'versionRange', 'must be a semver range');
    if (raw.observation !== 'needs-upgrade-to' && raw.observation !== 'works-on-target') c.add('SCHEMA', 'observation', 'must be needs-upgrade-to or works-on-target');
    if (raw.upgradeTo !== null && (typeof raw.upgradeTo !== 'string' || !VERSION_RE.test(raw.upgradeTo) || semver.valid(raw.upgradeTo) === null)) c.add('SCHEMA', 'upgradeTo', 'must be a version or null');
    if (raw.observation === 'needs-upgrade-to' && raw.upgradeTo === null) c.add('SCHEMA', 'upgradeTo', 'is required for needs-upgrade-to');
    checkScope(c, raw.scope, 'scope');
    if (!Array.isArray(raw.confirmations)) c.add('SCHEMA', 'confirmations', 'must be a list');
    else raw.confirmations.forEach((x, i) => {
      if (!isObj(x)) { c.add('SCHEMA', `confirmations[${i}]`, 'must be an object'); return; }
      c.keys(x, ['service', 'at'], `confirmations[${i}]`);
      if (typeof x.service !== 'string' || !SERVICE_ID_RE.test(x.service)) c.add('SCHEMA', `confirmations[${i}].service`, 'must be a service id');
      if (!isInstant(x.at)) c.add('SCHEMA', `confirmations[${i}].at`, 'must be an ISO instant');
    });
  } else if (t === 'finding-outcome') {
    c.keys(raw, ['id', 'type', 'ruleId', 'outcome', 'recipeId', 'fixCategory', 'label', 'scope', 'services', 'count', ...COMMON_END], '');
    if (typeof raw.ruleId !== 'string' || !RULE_RE.test(raw.ruleId)) c.add('SCHEMA', 'ruleId', 'must look like NX-R003');
    if (!OUTCOME_KINDS.includes(raw.outcome as OutcomeKind)) c.add('SCHEMA', 'outcome', `must be one of ${OUTCOME_KINDS.join(', ')}`);
    if (raw.recipeId !== null && (typeof raw.recipeId !== 'string' || !RECIPE_RE.test(raw.recipeId))) c.add('SCHEMA', 'recipeId', 'must be a recipe id or null');
    if (!FIX_CATEGORIES.includes(raw.fixCategory as FixCategory)) c.add('SCHEMA', 'fixCategory', `must be one of ${FIX_CATEGORIES.join(', ')}`);
    const lp = checkLabel(raw.label, maxLabel);
    if (lp !== null) c.add('LABEL_REJECTED', 'label', `the label is not acceptable (${lp.toLowerCase().replace('_', ' ')})`);
    checkScope(c, raw.scope, 'scope');
    if (!Array.isArray(raw.services) || raw.services.length === 0 || !raw.services.every((s) => typeof s === 'string' && SERVICE_ID_RE.test(s)) || new Set(raw.services).size !== raw.services.length) c.add('SCHEMA', 'services', 'must be a non-empty list of distinct service ids');
    if (!posInt(raw.count, 1000000)) c.add('SCHEMA', 'count', 'must be a positive integer');
  } else if (t === 'service-profile') {
    c.keys(raw, ['id', 'type', 'service', 'facts', ...COMMON_END], '');
    if (typeof raw.service !== 'string' || !SERVICE_ID_RE.test(raw.service)) c.add('SCHEMA', 'service', 'must be a service id');
    if (!isObj(raw.facts)) c.add('SCHEMA', 'facts', 'must be an object');
    else {
      const f = raw.facts;
      c.keys(f, ['fromMajor', 'frameworks', 'packageManager', 'lockfileVersion', 'moduleType', 'hasTypescript', 'inventoryCounts', 'dependencies'], 'facts');
      if (!Number.isInteger(f.fromMajor) || (f.fromMajor as number) < 4 || (f.fromMajor as number) > 23) c.add('SCHEMA', 'facts.fromMajor', 'must be a Node.js major below 24');
      if (!Array.isArray(f.frameworks) || !f.frameworks.every((s) => typeof s === 'string' && TOKEN_RE.test(s))) c.add('SCHEMA', 'facts.frameworks', 'must be a list of framework names');
      if (f.packageManager !== null && (typeof f.packageManager !== 'string' || !TOKEN_RE.test(f.packageManager))) c.add('SCHEMA', 'facts.packageManager', 'must be a name or null');
      if (f.lockfileVersion !== null && (!Number.isInteger(f.lockfileVersion) || (f.lockfileVersion as number) < 0 || (f.lockfileVersion as number) > 100)) c.add('SCHEMA', 'facts.lockfileVersion', 'must be an integer or null');
      if (f.moduleType !== 'commonjs' && f.moduleType !== 'module') c.add('SCHEMA', 'facts.moduleType', 'must be commonjs or module');
      if (typeof f.hasTypescript !== 'boolean') c.add('SCHEMA', 'facts.hasTypescript', 'must be true or false');
      if (f.inventoryCounts !== null) {
        if (!isObj(f.inventoryCounts)) c.add('SCHEMA', 'facts.inventoryCounts', 'must be an object or null');
        else {
          c.keys(f.inventoryCounts, ['http-route', 'message-consumer', 'scheduled-job'], 'facts.inventoryCounts');
          for (const k of ['http-route', 'message-consumer', 'scheduled-job']) if (!Number.isInteger(f.inventoryCounts[k]) || (f.inventoryCounts[k] as number) < 0) c.add('SCHEMA', `facts.inventoryCounts.${k}`, 'must be a non-negative integer');
        }
      }
      if (!isObj(f.dependencies)) c.add('SCHEMA', 'facts.dependencies', 'must be an object');
      else {
        const entries = Object.entries(f.dependencies);
        if (entries.length > 200) c.add('SCHEMA', 'facts.dependencies', 'holds at most 200 entries');
        for (const [name, version] of entries) {
          if (!PACKAGE_RE.test(name) || containsCanary(name)) c.add('SCHEMA', 'facts.dependencies', 'a key is not an npm package name');
          else if (typeof version !== 'string' || !DEP_VERSION_RE.test(version) || containsCanary(version)) c.add('SCHEMA', `facts.dependencies.${safeKey(name)}`, 'must be a version');
        }
      }
    }
  } else {
    c.keys(raw, ['id', 'type', 'service', 'fromMajor', 'engineerDays', 'findingCount', ...COMMON_END], '');
    if (typeof raw.service !== 'string' || !SERVICE_ID_RE.test(raw.service)) c.add('SCHEMA', 'service', 'must be a service id');
    if (!Number.isInteger(raw.fromMajor) || (raw.fromMajor as number) < 4 || (raw.fromMajor as number) > 23) c.add('SCHEMA', 'fromMajor', 'must be a Node.js major below 24');
    if (typeof raw.engineerDays !== 'number' || !Number.isFinite(raw.engineerDays) || raw.engineerDays <= 0 || raw.engineerDays > 10000) c.add('SCHEMA', 'engineerDays', 'must be a positive number');
    if (!Number.isInteger(raw.findingCount) || (raw.findingCount as number) < 0) c.add('SCHEMA', 'findingCount', 'must be a non-negative integer');
  }
  checkCommon(c, raw);
  if (c.list.length > 0) return { ok: false, problems: c.list };
  return { ok: true, fact: raw as unknown as Fact };
}

/* ------------------------------------- canonical serialisation ------------------------------------- */

const pick = (o: object, keys: readonly string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k of keys) { const v = (o as Record<string, unknown>)[k]; if (v !== undefined) out[k] = v; }
  return out;
};

function orderedFact(f: Fact): Record<string, unknown> {
  const signoff = f.ownerSignoff === null ? null : pick(f.ownerSignoff, ['approver', 'approvalRef', 'at']);
  const end = { tier: f.tier, status: f.status, trustedBy: f.trustedBy };
  const tail = { ownerSignoff: signoff, observedAt: f.observedAt, expiresAt: f.expiresAt, ...(f.uncertified === true ? { uncertified: true } : {}) };
  const scope = (s: Scope): Record<string, unknown> => ({ nodeFrom: s.nodeFrom, nodeTo: s.nodeTo });
  switch (f.type) {
    case 'dependency-observation':
      return { id: f.id, type: f.type, package: f.package, versionRange: f.versionRange, observation: f.observation, upgradeTo: f.upgradeTo, scope: scope(f.scope), ...end, confirmations: f.confirmations.map((x) => ({ service: x.service, at: x.at })), ...tail };
    case 'finding-outcome':
      return { id: f.id, type: f.type, ruleId: f.ruleId, outcome: f.outcome, recipeId: f.recipeId, fixCategory: f.fixCategory, label: f.label, scope: scope(f.scope), services: f.services, count: f.count, ...end, ...tail };
    case 'service-profile': {
      const p = f.facts;
      const deps: Record<string, string> = {};
      for (const k of Object.keys(p.dependencies).sort()) deps[k] = p.dependencies[k]!;
      const inv = p.inventoryCounts === null ? null : { 'http-route': p.inventoryCounts['http-route'], 'message-consumer': p.inventoryCounts['message-consumer'], 'scheduled-job': p.inventoryCounts['scheduled-job'] };
      return {
        id: f.id, type: f.type, service: f.service,
        facts: { fromMajor: p.fromMajor, frameworks: p.frameworks, packageManager: p.packageManager, lockfileVersion: p.lockfileVersion, moduleType: p.moduleType, hasTypescript: p.hasTypescript, inventoryCounts: inv, dependencies: deps },
        ...end, ...tail,
      };
    }
    case 'effort':
      return { id: f.id, type: f.type, service: f.service, fromMajor: f.fromMajor, engineerDays: f.engineerDays, findingCount: f.findingCount, ...end, ...tail };
  }
}

/** One fact as its canonical line (no newline). */
export function serializeFact(f: Fact): string {
  return JSON.stringify(orderedFact(f));
}

/** A facts file: facts sorted by id, one line each, a trailing newline (empty text for no facts). */
export function serializeFacts(facts: readonly Fact[]): string {
  const sorted = [...facts].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted.map((f) => serializeFact(f) + '\n').join('');
}

/** The numeric part of an id. */
export const idNumber = (id: string): number => Number(id.slice(3));
export const makeId = (prefix: string, n: number): string => `${prefix}-${String(n).padStart(4, '0')}`;

export const addDays = (iso: string, days: number): string => new Date(Date.parse(iso) + days * 86400000).toISOString();
