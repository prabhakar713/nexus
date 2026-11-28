import path from 'node:path';
import type { ChainEntry, VerifyResult } from '../core/hashchain.js';
import { findForbiddenContent, verifyChain } from '../core/hashchain.js';
import { errorCode, type FsPort } from '../fleet/ports.js';
import { Refusal } from '../fleet/refusal.js';
import { confirmingServices, statusAt, supportsTrust } from './expiry.js';
import { validateProposal, type Proposal } from './proposals.js';
import {
  FACT_KINDS, FACT_TYPES, ID_RE, JOURNAL_FILE, MEMORY_FILE, PROPOSAL_ID_RE, idNumber, parseMemoryConfig, serializeFact, validateFact,
  type Fact, type FactType, type MemoryConfig,
} from './schema.js';

/**
 * Reading and verifying a memory folder (T45, SPEC 5.3 and 5.10). `readStore` never throws for a broken folder: it returns what it could read and a list of problems;
 * `memory verify` prints them (exit 1; exit 2 for the unreadable ones), every other command calls `requireHealthy` first so that nothing is learned from, or
 * suggested out of, a folder that does not verify.
 *
 * What is checked: memory.json; the journal chain (hash chain, BOM, CRLF, empty); every fact against the schema whitelist (unknown keys, tier, labels, ids, type by
 * file); the canonical form of the facts files (a warning, FORMAT_NONCANONICAL); trust that the evidence does not support (TRUST_UNSUPPORTED); duplicate
 * confirmations; the projection rule (every fact id in exactly one `learn.append.added` list and the reverse); journal references; proposals.
 */

export interface StoreProblem { code: string; path: string | null; detail: string }

export interface Store {
  dir: string;
  config: MemoryConfig;
  facts: Fact[];
  proposals: Proposal[];
  chain: VerifyResult;
  journalText: string;
  /** The verified journal entries (empty when the journal is missing, empty or broken). */
  entries: ChainEntry[];
  problems: StoreProblem[];
  warnings: StoreProblem[];
}

/** Problems that mean "this folder cannot be read at all" (exit 2 of `memory verify`). */
export const UNREADABLE_CODES: readonly string[] = ['LEDGER_FORMAT', 'LEDGER_EMPTY', 'MEMORY_NOT_FOUND', 'MEMORY_CONFIG_INVALID'];

const HEX64 = /^[0-9a-f]{64}$/;
const SERVICE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const idList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && ID_RE.test(x));

export const JOURNAL_EVENTS = ['memory.init', 'learn.append', 'memory.signoff', 'memory.expire', 'proposal.create', 'proposal.link'] as const;

/** Why a journal entry's data is not acceptable, or null. */
export function journalDataProblem(e: ChainEntry): string | null {
  const d = e.data;
  switch (e.event) {
    case 'memory.init': return d.schema === 1 ? null : 'memory.init needs schema 1';
    case 'learn.append':
      if (typeof d.service !== 'string' || !SERVICE_ID_RE.test(d.service)) return 'learn.append needs a service id';
      if (typeof d.evidenceSha256 !== 'string' || !HEX64.test(d.evidenceSha256)) return 'learn.append needs evidenceSha256';
      if (!idList(d.added) || !idList(d.confirmed)) return 'learn.append needs added and confirmed id lists';
      return null;
    case 'memory.signoff': return typeof d.approver === 'string' && typeof d.approvalRef === 'string' && idList(d.factIds) ? null : 'memory.signoff needs approver, approvalRef and factIds';
    case 'memory.expire': return typeof d.factId === 'string' && ID_RE.test(d.factId) && typeof d.reasonCode === 'string' ? null : 'memory.expire needs factId and reasonCode';
    case 'proposal.create': return typeof d.proposalId === 'string' && PROPOSAL_ID_RE.test(d.proposalId) && typeof d.ruleId === 'string' && Number.isInteger(d.supportingCount) ? null : 'proposal.create needs proposalId, ruleId and supportingCount';
    case 'proposal.link': return typeof d.proposalId === 'string' && PROPOSAL_ID_RE.test(d.proposalId) && typeof d.recipeId === 'string' && typeof d.approvalRef === 'string' ? null : 'proposal.link needs proposalId, recipeId and approvalRef';
    default: return `unknown event ${/^[a-z.]{1,30}$/.test(e.event) ? e.event : '<event>'}`;
  }
}

function readText(fs: FsPort, file: string): string | null {
  try {
    return fs.readFileSync(file).toString('utf8');
  } catch (e) {
    if (errorCode(e) === 'ENOENT') return null;
    throw new Refusal('LEDGER_FORMAT', `${path.basename(file)} cannot be read`);
  }
}

const lineSplit = (text: string): string[] => {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
};

export function readStore(dirArg: string, fs: FsPort): Store {
  const dir = path.resolve(dirArg);
  const configText = readText(fs, path.join(dir, MEMORY_FILE));
  if (configText === null) throw new Refusal('MEMORY_NOT_FOUND', `${MEMORY_FILE} not found in the memory folder: run \`nexus memory init\` first`);
  const parsedConfig = parseMemoryConfig(configText);
  if (!parsedConfig.ok) throw new Refusal('MEMORY_CONFIG_INVALID', `${MEMORY_FILE} is invalid (${parsedConfig.problems.length} problem${parsedConfig.problems.length === 1 ? '' : 's'})`, { problems: parsedConfig.problems });
  const config = parsedConfig.config;
  const problems: StoreProblem[] = [];
  const warnings: StoreProblem[] = [];
  const add = (code: string, p: string | null, detail: string): void => { problems.push({ code, path: p, detail }); };

  // ---- facts
  const facts: Fact[] = [];
  const seenIds = new Set<string>();
  let anyFacts = false;
  for (const type of FACT_TYPES) {
    const file = FACT_KINDS[type].file;
    const text = readText(fs, path.join(dir, file));
    if (text === null) continue;
    const lines = lineSplit(text);
    const ofFile: Fact[] = [];
    lines.forEach((line, i) => {
      const where = `${file}:${i + 1}`;
      if (line.trim() === '') { warnings.push({ code: 'FORMAT_NONCANONICAL', path: where, detail: 'blank line' }); return; }
      let raw: unknown;
      try { raw = JSON.parse(line); } catch { add('FACT_INVALID', where, 'the line is not valid JSON'); return; }
      const v = validateFact(raw, config.policy.maxLabelLength);
      if (!v.ok) {
        const first = v.problems.find((p) => p.code === 'TIER_FORBIDDEN') ?? v.problems.find((p) => p.code === 'UNKNOWN_FIELD') ?? v.problems.find((p) => p.code === 'LABEL_REJECTED') ?? v.problems[0]!;
        add(first.code === 'SCHEMA' ? 'FACT_INVALID' : first.code, `${where} ${first.path}`, first.message);
        return;
      }
      const f = v.fact;
      if (f.type !== type) { add('FACT_INVALID', where, `a ${f.type} fact does not belong in ${file}`); return; }
      if (seenIds.has(f.id)) { add('DUPLICATE_ID', where, `duplicate fact id ${f.id}`); return; }
      const bad = findForbiddenContent(f, { maxString: 300 });
      if (bad !== null) { add('FACT_INVALID', where, `forbidden content (${bad.reason.toLowerCase().replace('_', ' ')}) at ${bad.field}`); return; }
      seenIds.add(f.id);
      ofFile.push(f);
      if (serializeFact(f) !== line) warnings.push({ code: 'FORMAT_NONCANONICAL', path: where, detail: 'the line is not in canonical form (key order or spacing)' });
    });
    for (let i = 1; i < ofFile.length; i++) if (ofFile[i - 1]!.id > ofFile[i]!.id) { warnings.push({ code: 'FORMAT_NONCANONICAL', path: file, detail: 'facts are not sorted by id' }); break; }
    if (lines.length > 0) anyFacts = true;
    facts.push(...ofFile);
  }
  facts.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // ---- facts: trust and consistency
  for (const f of facts) {
    if (f.status === 'trusted' && f.trustedBy === null) add('TRUST_UNSUPPORTED', f.id, 'a trusted fact needs trustedBy');
    else if (f.status === 'trusted' && f.trustedBy === 'owner-signoff' && f.ownerSignoff === null) add('TRUST_UNSUPPORTED', f.id, 'trustedBy owner-signoff needs an ownerSignoff');
    else if (f.status === 'trusted' && f.uncertified === true) add('TRUST_UNSUPPORTED', f.id, 'an uncertified fact is never trusted');
    else if (f.status === 'trusted' && f.trustedBy === 'confirmations' && confirmingServices(f).length < 1) add('TRUST_UNSUPPORTED', f.id, 'trustedBy confirmations needs confirmations');
    else if (f.status === 'trusted' && !supportsTrust(f, config.policy)) warnings.push({ code: 'TRUST_DEMOTED', path: f.id, detail: 'the fact no longer has the confirmations the policy requires: it is treated as a candidate' });
    if (f.status === 'candidate' && f.trustedBy !== null) add('TRUST_UNSUPPORTED', f.id, 'a candidate must have trustedBy null');
    if (f.type === 'dependency-observation' && new Set(f.confirmations.map((c) => c.service)).size !== f.confirmations.length) add('DUPLICATE_CONFIRMATION', f.id, 'a service confirms a fact at most once');
    if (f.type === 'finding-outcome' && f.count < f.services.length) add('FACT_INVALID', f.id, 'count is smaller than the number of services');
  }

  // ---- proposals
  const proposals: Proposal[] = [];
  const proposalDir = path.join(dir, 'proposals');
  let proposalNames: string[] = [];
  try { proposalNames = fs.readdirSync(proposalDir).filter((n) => /\.json$/.test(n)).sort(); } catch { proposalNames = []; }
  for (const name of proposalNames) {
    const where = `proposals/${name}`;
    const text = readText(fs, path.join(proposalDir, name));
    let raw: unknown;
    try { raw = JSON.parse((text ?? '').replace(/^\uFEFF/, '')); } catch { add('PROPOSAL_INVALID', where, 'the file is not valid JSON'); continue; }
    const v = validateProposal(raw, config.policy.maxLabelLength);
    if (!v.ok) { add('PROPOSAL_INVALID', `${where} ${v.problems[0]!.path}`, v.problems[0]!.message); continue; }
    if (`${v.proposal.id}.json` !== name) { add('PROPOSAL_INVALID', where, 'the file name does not match the proposal id'); continue; }
    proposals.push(v.proposal);
  }

  // ---- journal
  const journalText = readText(fs, path.join(dir, JOURNAL_FILE));
  let chain: VerifyResult;
  let entries: ChainEntry[] = [];
  if (journalText === null) {
    chain = verifyChain('');
    if (anyFacts || proposals.length > 0) add('LEDGER_EMPTY', JOURNAL_FILE, 'journal.jsonl is missing but facts exist');
  } else {
    chain = verifyChain(journalText);
    for (const p of chain.problems) add(p.code, p.seq === null ? JOURNAL_FILE : `${JOURNAL_FILE} seq ${p.seq}`, p.detail);
    if (chain.ok) entries = chain.parsed;
    if (chain.ok && journalText.length > 0 && chain.entries === 0) add('LEDGER_EMPTY', JOURNAL_FILE, 'journal.jsonl is empty');
  }
  if (journalText !== null && chain.ok) {
    for (const w of chain.warnings) warnings.push({ code: w.code, path: `${JOURNAL_FILE} seq ${w.seq}`, detail: w.code === 'CLOCK_BEHIND' ? 'ts is earlier than the previous entry' : 'the line is not in canonical form' });
    entries.forEach((e, i) => {
      const bad = journalDataProblem(e);
      if (bad !== null) add(e.event.startsWith('memory.') || e.event.startsWith('learn.') || e.event.startsWith('proposal.') ? 'JOURNAL_INVALID' : 'UNKNOWN_EVENT', `${JOURNAL_FILE} seq ${e.seq}`, bad);
      else if ((i === 0) !== (e.event === 'memory.init')) add('JOURNAL_INVALID', `${JOURNAL_FILE} seq ${e.seq}`, i === 0 ? 'the first entry must be memory.init' : 'memory.init only appears first');
    });
    // projection rule
    const addedBy = new Map<string, number[]>();
    for (const e of entries) if (e.event === 'learn.append' && idList(e.data.added)) for (const id of e.data.added) addedBy.set(id, [...(addedBy.get(id) ?? []), e.seq]);
    for (const f of facts) {
      const where = addedBy.get(f.id) ?? [];
      if (where.length === 0) add('PROJECTION_MISMATCH', f.id, `fact ${f.id} is in a facts file but in no learn.append added list`);
      else if (where.length > 1) add('PROJECTION_MISMATCH', f.id, `fact ${f.id} is in ${where.length} added lists`);
    }
    for (const [id, where] of addedBy) if (!seenIds.has(id)) add('PROJECTION_MISMATCH', id, `learn.append seq ${where[0]} lists ${id} but no facts file has it`);
    const proposalIds = new Set(proposals.map((p) => p.id));
    const created = new Set<string>();
    for (const e of entries) {
      if (e.event === 'proposal.create' && typeof e.data.proposalId === 'string') { created.add(e.data.proposalId); if (!proposalIds.has(e.data.proposalId)) add('PROJECTION_MISMATCH', e.data.proposalId, `proposal.create seq ${e.seq} names a proposal that has no file`); }
      if (e.event === 'proposal.link' && typeof e.data.proposalId === 'string' && !proposalIds.has(e.data.proposalId)) add('PROJECTION_MISMATCH', e.data.proposalId, `proposal.link seq ${e.seq} names a proposal that has no file`);
      if (e.event === 'memory.signoff' && idList(e.data.factIds)) for (const id of e.data.factIds) if (!seenIds.has(id)) add('JOURNAL_REFERENCE', id, `memory.signoff seq ${e.seq} names a fact that does not exist`);
      if (e.event === 'memory.expire' && typeof e.data.factId === 'string' && !seenIds.has(e.data.factId)) add('JOURNAL_REFERENCE', e.data.factId, `memory.expire seq ${e.seq} names a fact that does not exist`);
    }
    for (const p of proposals) if (!created.has(p.id)) add('PROJECTION_MISMATCH', p.id, `proposal ${p.id} has no proposal.create entry`);
  }

  return { dir, config, facts, proposals, chain, journalText: journalText ?? '', entries, problems, warnings };
}

/** The refusal for a store that does not verify (so no command learns from, or suggests out of, a folder with problems). */
export function requireHealthy(store: Store): void {
  const first = store.problems[0];
  if (first === undefined) return;
  throw new Refusal(first.code, `the memory folder does not verify: ${first.detail}`, { problems: store.problems.length, path: first.path });
}

/** Next free id for a fact type: max over the facts present and over every id the journal ever added (ids are never reused). */
export function nextFactId(store: Store, type: FactType): string {
  const prefix = FACT_KINDS[type].prefix;
  let max = 0;
  for (const f of store.facts) if (f.id.startsWith(prefix + '-')) max = Math.max(max, idNumber(f.id));
  for (const e of store.entries) if (e.event === 'learn.append' && idList(e.data.added)) for (const id of e.data.added) if (id.startsWith(prefix + '-')) max = Math.max(max, idNumber(id));
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

export function nextIdAfter(prefix: string, taken: readonly string[]): string {
  const max = taken.filter((id) => id.startsWith(prefix + '-')).reduce((m, id) => Math.max(m, idNumber(id)), 0);
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

export const statusOfFact = (store: Store, f: Fact, nowMs: number): ReturnType<typeof statusAt> => statusAt(f, nowMs, store.config.policy);

/** Journal entry lookups used by learn (idempotence) and signoff (separation of duties). */
export function learnedServices(entries: readonly ChainEntry[]): Map<string, { evidenceSha256: string; seq: number; actor: string }> {
  const out = new Map<string, { evidenceSha256: string; seq: number; actor: string }>();
  for (const e of entries) {
    if (e.event === 'learn.append' && typeof e.data.service === 'string' && typeof e.data.evidenceSha256 === 'string') out.set(e.data.service, { evidenceSha256: e.data.evidenceSha256, seq: e.seq, actor: e.actor });
  }
  return out;
}

/** The actors of the learn.append entries that added or confirmed a fact. */
export function learnersOf(entries: readonly ChainEntry[], id: string): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    if (e.event !== 'learn.append') continue;
    const touched = [...(idList(e.data.added) ? e.data.added : []), ...(idList(e.data.confirmed) ? e.data.confirmed : [])];
    if (touched.includes(id)) out.add(e.actor);
  }
  return [...out].sort();
}
