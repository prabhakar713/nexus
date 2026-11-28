import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { IDENTITY_VERIFIED } from '../core/roles.js';
import { appendUnderLock } from '../fleet/ledger.js';
import { actorOf, checkApprovalRef, checkName, checkReasonCode, labelRejected } from '../fleet/prepare.js';
import { withRetry } from '../fleet/ports.js';
import { guarded, parseInstant, Refusal } from '../fleet/refusal.js';
import { statusAt, isExpired } from '../memory/expiry.js';
import {
  ADVICE_NOTICE, similarDocument, similarText, suggestDocument, suggestText, type SimilarArgs, type SuggestArgs,
} from '../memory/advice.js';
import { commitMemory, withMemoryDeps, type MemoryDeps } from '../memory/journal.js';
import { learnOutcomes, type LearnArgs } from '../memory/learn.js';
import { FOUR_TESTS, serializeProposal } from '../memory/proposals.js';
import {
  DEFAULT_POLICY, FACT_KINDS, FACT_TYPES, ID_RE, JOURNAL_FILE, JOURNAL_LOCK, MEMORY_FILE, PROPOSAL_ID_RE, serializeFacts, serializeMemoryConfig,
  type Fact, type FactType, type MemoryConfig,
} from '../memory/schema.js';
import { learnersOf, readStore, UNREADABLE_CODES, type Store } from '../memory/store.js';
import { egressCheck } from '../core/egress.js';
import { RECIPES } from '../recipes/index.js';

/**
 * `nexus learn`, `nexus similar`, `nexus suggest`, `nexus memory ...` (T45, SPEC phase 3 section 5). Pure handlers: no commander, no printing, no process.exit.
 * State-changing commands (learn, memory init|signoff|expire|link-proposal) exit 2 on a refusal and write nothing. `similar`, `suggest`, `memory list|proposals`
 * write nothing; `memory verify` exits 0 (ok), 1 (problems) or 2 (unreadable). Names in sign-offs are attestations, not authenticated identities.
 */

const KIND = 'nexus-memory-refusal';
const OUTPUT_FORMATS = ['json', 'text'] as const;

function checkFormat(v: string | undefined): 'json' | 'text' {
  if (v === undefined || v === 'json') return 'json';
  if (v === 'text') return 'text';
  throw new Error(`--format must be one of ${OUTPUT_FORMATS.join(', ')}`);
}

/** --memory, else NEXUS_MEMORY; an Error (exit 2) when neither is given. */
export function resolveMemoryDir(opt: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const v = opt ?? (env.NEXUS_MEMORY !== undefined && env.NEXUS_MEMORY !== '' ? env.NEXUS_MEMORY : undefined);
  if (v === undefined || v === '') throw new Error('the memory folder is required: pass --memory <dir> or set NEXUS_MEMORY');
  return path.resolve(v);
}

/* ------------------------------------------- learn, similar, suggest ------------------------------------------- */

export type LearnCommandArgs = Omit<LearnArgs, 'memory'> & { memory: string | undefined };

export function runLearn(args: LearnCommandArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, async () => {
    const deps = withMemoryDeps(partial);
    const doc = await learnOutcomes({ ...args, memory: resolveMemoryDir(args.memory) }, deps);
    return { exitCode: 0, stdout: { ...doc, identityVerified: IDENTITY_VERIFIED } };
  });
}

export type SimilarCommandArgs = Omit<SimilarArgs, 'memory'> & { memory: string | undefined; format?: string | undefined };

export function runSimilar(args: SimilarCommandArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const format = checkFormat(args.format);
    const doc = similarDocument({ ...args, memory: resolveMemoryDir(args.memory) }, withMemoryDeps(partial));
    return format === 'text' ? { exitCode: 0, stdoutText: similarText(doc) } : { exitCode: 0, stdout: doc };
  });
}

export type SuggestCommandArgs = Omit<SuggestArgs, 'memory'> & { memory: string | undefined; format?: string | undefined };

export function runSuggest(args: SuggestCommandArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, async () => {
    const format = checkFormat(args.format);
    const doc = await suggestDocument({ ...args, memory: resolveMemoryDir(args.memory) }, withMemoryDeps(partial));
    return format === 'text' ? { exitCode: 0, stdoutText: suggestText(doc) } : { exitCode: 0, stdout: doc };
  });
}

/* ------------------------------------------------ memory init ------------------------------------------------ */

export interface MemoryInitArgs {
  memory: string | undefined;
  actor?: string | undefined;
  now?: string | undefined;
  /** Additional steward names (the actor is always a steward). */
  steward?: string[] | undefined;
  /** Service-owner names allowed to sign off facts (can be added later by editing memory.json). */
  serviceOwner?: string[] | undefined;
}

function names(list: string[] | undefined, flag: string): string[] {
  const out: string[] = [];
  for (const n of list ?? []) { checkName(n, flag); if (!out.includes(n)) out.push(n); }
  return out;
}

export function runMemoryInit(args: MemoryInitArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const actor = actorOf(args.actor);
    const ts = parseInstant(args.now, '--now', deps.clock);
    const dir = resolveMemoryDir(args.memory);
    const stewards = [...new Set([actor, ...names(args.steward, '--steward')])];
    const owners = names(args.serviceOwner, '--service-owner');
    const config: MemoryConfig = {
      schema: 1, createdAt: ts, classification: 'internal',
      roles: { steward: stewards, 'service-owner': owners },
      policy: { ...DEFAULT_POLICY, expiryDays: { ...DEFAULT_POLICY.expiryDays } },
    };
    const text = serializeMemoryConfig(config);
    const hit = egressCheck(text, { mode: 'standard' });
    if (!hit.ok) throw new Refusal('LABEL_REJECTED', 'a name looks like a secret: nothing was written');
    const file = path.join(dir, MEMORY_FILE);
    if (deps.fs.existsSync(file)) throw new Refusal('ALREADY_INITIALISED', `${MEMORY_FILE} already exists: a memory folder is initialised once`);
    if (deps.fs.existsSync(path.join(dir, JOURNAL_FILE))) throw new Refusal('ALREADY_INITIALISED', `${JOURNAL_FILE} already exists in this folder`);
    deps.fs.mkdirSync(dir);
    try {
      withRetry(deps.fs, () => deps.fs.writeFileSync(file, text, 'wx'));
    } catch {
      throw new Refusal('LEDGER_WRITE_FAILED', `${MEMORY_FILE} could not be created`);
    }
    const out = appendUnderLock(dir, {
      fs: deps.fs, lockName: JOURNAL_LOCK, fileName: JOURNAL_FILE, allowGenesis: true,
      plan: () => ({ entries: [{ ts, actor, event: 'memory.init', service: null, data: { schema: 1 } }] }),
    });
    const e = out.appended[0]!;
    return { exitCode: 0, stdout: { schema: 1, kind: 'nexus-memory-write', event: e.event, seq: e.seq, hash: e.hash, identityVerified: IDENTITY_VERIFIED, warnings: owners.length === 0 ? [{ code: 'NO_SERVICE_OWNER', detail: 'roles.service-owner is empty: no fact can be signed off until memory.json lists service owners' }] : [] } };
  });
}

/* ----------------------------------------------- memory verify ----------------------------------------------- */

export interface MemoryReadArgs { memory: string | undefined; now?: string | undefined }

export function runMemoryVerify(args: MemoryReadArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const store = readStore(resolveMemoryDir(args.memory), deps.fs);
    const counts: Record<string, number> = {};
    for (const t of FACT_TYPES) counts[t] = store.facts.filter((f) => f.type === t).length;
    const tiers: Record<string, number> = {};
    for (const f of store.facts) tiers[f.tier] = (tiers[f.tier] ?? 0) + 1;
    const ok = store.problems.length === 0;
    const unreadable = store.problems.some((p) => UNREADABLE_CODES.includes(p.code));
    const doc = {
      schema: 1, kind: 'nexus-memory-verify', ok,
      chain: { ok: store.chain.ok, entries: store.chain.entries, head: store.chain.head },
      facts: counts, proposals: store.proposals.length, tiers,
      problems: store.problems, warnings: store.warnings,
    };
    return { exitCode: ok ? 0 : unreadable ? 2 : 1, stdout: doc };
  });
}

/* ------------------------------------------------- memory list ------------------------------------------------- */

export interface MemoryListArgs extends MemoryReadArgs { type?: string | undefined; status?: string | undefined }

function describeFact(f: Fact): Record<string, unknown> {
  switch (f.type) {
    case 'dependency-observation': return { package: f.package, versionRange: f.versionRange, observation: f.observation, upgradeTo: f.upgradeTo, confirmations: f.confirmations.length };
    case 'finding-outcome': return { ruleId: f.ruleId, outcome: f.outcome, fixCategory: f.fixCategory, recipeId: f.recipeId, services: f.services.length };
    case 'service-profile': return { service: f.service };
    case 'effort': return { service: f.service, fromMajor: f.fromMajor, engineerDays: f.engineerDays };
  }
}

export function runMemoryList(args: MemoryListArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const ts = parseInstant(args.now, '--now', deps.clock);
    if (args.type !== undefined && !(FACT_TYPES as readonly string[]).includes(args.type)) throw new Error(`--type must be one of ${FACT_TYPES.join(', ')}`);
    if (args.status !== undefined && !['candidate', 'trusted', 'expired'].includes(args.status)) throw new Error('--status must be candidate, trusted or expired');
    const store = readStore(resolveMemoryDir(args.memory), deps.fs);
    if (store.problems.length > 0) throw new Refusal(store.problems[0]!.code, `the memory folder does not verify: ${store.problems[0]!.detail}`, { problems: store.problems.length });
    const nowMs = Date.parse(ts);
    const items = store.facts
      .map((f) => ({ f, status: statusAt(f, nowMs, store.config.policy) }))
      .filter(({ f, status }) => (args.type === undefined || f.type === args.type) && (args.status === undefined || status === args.status))
      .map(({ f, status }) => ({
        id: f.id, type: f.type, status, trustedBy: f.trustedBy, observedAt: f.observedAt, expiresAt: f.expiresAt, uncertified: f.uncertified === true,
        ...describeFact(f), basis: 'observed-internally', verified: false,
      }));
    return { exitCode: 0, stdout: { schema: 1, kind: 'nexus-memory-list', notice: ADVICE_NOTICE, now: ts, items } };
  });
}

/* ----------------------------------------------- memory proposals ----------------------------------------------- */

export function runMemoryProposals(args: { memory: string | undefined }, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const store = readStore(resolveMemoryDir(args.memory), deps.fs);
    if (store.problems.length > 0) throw new Refusal(store.problems[0]!.code, `the memory folder does not verify: ${store.problems[0]!.detail}`, { problems: store.problems.length });
    const items = store.proposals.map((p) => ({
      id: p.id, status: p.status, ruleId: p.ruleId, label: p.label, fixCategory: p.fixCategory, supportingCount: p.supportingCount, supportingServices: p.supportingServices,
      bankingSensitive: p.bankingSensitive, neverAutoApplied: p.neverAutoApplied, fourRecipeTests: p.graduation.fourRecipeTests, recipeId: p.graduation.recipeId,
    }));
    return { exitCode: 0, stdout: { schema: 1, kind: 'nexus-memory-proposals', notice: ADVICE_NOTICE, items } };
  });
}

/* ------------------------------------------- state-changing: common ------------------------------------------- */

interface WriteArgs { memory: string | undefined; actor?: string | undefined; now?: string | undefined }

function requireSteward(store: Store, actor: string): void {
  if (!store.config.roles.steward.includes(actor)) throw new Refusal('ACTOR_ROLE', 'the actor is not listed in roles.steward of memory.json');
}

function writeDoc(event: string, seq: number, hash: string, extra: Record<string, unknown>, warnings: Array<{ code: string; detail: string }> = []): CommandResult {
  return { exitCode: 0, stdout: { schema: 1, kind: 'nexus-memory-write', event, seq, hash, ...extra, identityVerified: IDENTITY_VERIFIED, warnings } };
}

const factFile = (type: FactType): string => FACT_KINDS[type].file;

/* ------------------------------------------------ memory signoff ------------------------------------------------ */

export interface MemorySignoffArgs extends WriteArgs { factIds: string[]; approver: string | undefined; approvalRef: string | undefined }

export function runMemorySignoff(args: MemorySignoffArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const actor = actorOf(args.actor);
    const ts = parseInstant(args.now, '--now', deps.clock);
    const approver = checkName(args.approver, '--approver')!;
    const approvalRef = checkApprovalRef(args.approvalRef);
    const ids = [...new Set(args.factIds)].sort();
    if (ids.length === 0) throw labelRejected('<factId>', 'is required (one or more fact ids)');
    for (const id of ids) if (!ID_RE.test(id)) throw labelRejected('<factId>', 'must look like DO-0001');
    const dir = resolveMemoryDir(args.memory);
    const done = commitMemory(dir, deps, actor, ts, ({ store }) => {
      requireSteward(store, actor);
      if (!store.config.roles['service-owner'].includes(approver)) throw new Refusal('APPROVER_ROLE', 'the approver is not listed in roles.service-owner of memory.json');
      if (approver === actor) throw new Refusal('SEPARATION_OF_DUTIES', 'the approver and the actor must be different people');
      const nowMs = Date.parse(ts);
      const facts: Fact[] = store.facts.map((f) => structuredClone(f));
      const changed = new Set<FactType>();
      for (const id of ids) {
        const f = facts.find((x) => x.id === id);
        if (f === undefined) throw new Refusal('FACT_NOT_FOUND', `fact ${id} does not exist`);
        if (isExpired(f, nowMs)) throw new Refusal('FACT_EXPIRED', `fact ${id} is expired: an expired fact cannot be signed off`);
        if (f.uncertified === true) throw new Refusal('FACT_UNCERTIFIED', `fact ${id} comes from an uncertified service: it is never trusted`);
        if (f.ownerSignoff !== null) throw new Refusal('ALREADY_SIGNED_OFF', `fact ${id} already has an owner sign-off`);
        if (learnersOf(store.entries, id).includes(approver)) throw new Refusal('SEPARATION_OF_DUTIES', `the approver recorded evidence for ${id} and cannot sign it off`);
        f.ownerSignoff = { approver, approvalRef, at: ts };
        if (f.status === 'candidate') { f.status = 'trusted'; f.trustedBy = 'owner-signoff'; }
        changed.add(f.type);
      }
      return {
        writes: FACT_TYPES.filter((t) => changed.has(t)).map((t) => ({ rel: factFile(t), text: serializeFacts(facts.filter((f) => f.type === t)), mode: 'replace' as const })),
        entries: [{ ts, actor, event: 'memory.signoff', service: null, data: { approver, approvalRef, factIds: ids } }],
        result: { factIds: ids },
      };
    });
    const e = done.appended[0]!;
    return writeDoc(e.event, e.seq, e.hash, { factIds: done.result.factIds });
  });
}

/* ------------------------------------------------ memory expire ------------------------------------------------ */

export interface MemoryExpireArgs extends WriteArgs { factId: string | undefined; reasonCode: string | undefined }

export function runMemoryExpire(args: MemoryExpireArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const actor = actorOf(args.actor);
    const ts = parseInstant(args.now, '--now', deps.clock);
    const reasonCode = checkReasonCode(args.reasonCode, '--reason-code', true)!;
    const id = args.factId;
    if (id === undefined || !ID_RE.test(id)) throw labelRejected('<factId>', 'must look like DO-0001');
    const dir = resolveMemoryDir(args.memory);
    const done = commitMemory(dir, deps, actor, ts, ({ store }) => {
      requireSteward(store, actor);
      const facts: Fact[] = store.facts.map((f) => structuredClone(f));
      const f = facts.find((x) => x.id === id);
      if (f === undefined) throw new Refusal('FACT_NOT_FOUND', `fact ${id} does not exist`);
      if (isExpired(f, Date.parse(ts))) throw new Refusal('FACT_EXPIRED', `fact ${id} is already expired`);
      f.expiresAt = ts;
      return {
        writes: [{ rel: factFile(f.type), text: serializeFacts(facts.filter((x) => x.type === f.type)), mode: 'replace' as const }],
        entries: [{ ts, actor, event: 'memory.expire', service: null, data: { factId: id, reasonCode } }],
        result: { factId: id },
      };
    });
    const e = done.appended[0]!;
    return writeDoc(e.event, e.seq, e.hash, { factId: done.result.factId });
  });
}

/* --------------------------------------------- memory link-proposal --------------------------------------------- */

export interface MemoryLinkArgs extends WriteArgs { proposalId: string | undefined; recipeId: string | undefined; approvalRef: string | undefined }

const RECIPE_ID_RE = /^[a-z0-9._-]{1,60}$/;

export function runMemoryLinkProposal(args: MemoryLinkArgs, partial?: Partial<MemoryDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withMemoryDeps(partial);
    const actor = actorOf(args.actor);
    const ts = parseInstant(args.now, '--now', deps.clock);
    const approvalRef = checkApprovalRef(args.approvalRef);
    const id = args.proposalId;
    if (id === undefined || !PROPOSAL_ID_RE.test(id)) throw labelRejected('<proposalId>', 'must look like RP-0001');
    if (args.recipeId === undefined || !RECIPE_ID_RE.test(args.recipeId)) throw labelRejected('--recipe-id', 'must match ^[a-z0-9._-]{1,60}$');
    const recipeId = args.recipeId;
    const dir = resolveMemoryDir(args.memory);
    const warnings: Array<{ code: string; detail: string }> = [];
    const done = commitMemory(dir, deps, actor, ts, ({ store }) => {
      requireSteward(store, actor);
      const p = store.proposals.find((x) => x.id === id);
      if (p === undefined) throw new Refusal('PROPOSAL_NOT_FOUND', `proposal ${id} does not exist`);
      if (p.status !== 'proposed') throw new Refusal('ALREADY_LINKED', `proposal ${id} is already linked`);
      const missing = FOUR_TESTS.filter((k) => p.graduation.fourRecipeTests[k] !== true);
      if (missing.length > 0) throw new Refusal('GRADUATION_TESTS_MISSING', `the four recipe tests are not all recorded as true (${missing.join(', ')}): a developer writes the recipe and its tests first`, { missing });
      if (!RECIPES.some((r) => r.id === recipeId)) warnings.push({ code: 'RECIPE_NOT_REGISTERED', detail: 'no recipe with this id is registered in this NEXUS build: link it again after the pull request that registers it is merged, or keep this link as a reference' });
      const linked = structuredClone(p);
      linked.status = 'linked';
      linked.graduation.recipeId = recipeId;
      linked.graduation.approvals = [...linked.graduation.approvals, { approvalRef, at: ts }];
      return {
        writes: [{ rel: `proposals/${id}.json`, text: serializeProposal(linked), mode: 'replace' as const }],
        entries: [{ ts, actor, event: 'proposal.link', service: null, data: { proposalId: id, recipeId, approvalRef } }],
        result: { proposalId: id },
      };
    });
    const e = done.appended[0]!;
    return writeDoc(e.event, e.seq, e.hash, { proposalId: done.result.proposalId, recipeId }, warnings);
  });
}
