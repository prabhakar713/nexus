import type { ChainEntry } from '../core/hashchain.js';
import type { FleetRegistry } from './registry.js';

/**
 * Replay of the fleet ledger (T44, SPEC 4.4): the state of every service is DERIVED by replaying verified ledger entries, never stored elsewhere.
 * The caller verifies the chain first (verifyChain) and passes the verified entries; replay() additionally checks that the events make sense
 * (a transition must start from the state the service is in, only the legal transitions exist, unblock returns to the state before the block),
 * so an attacker who recomputes every hash still cannot produce an impossible history: replay throws ReplayError (STATE_REPLAY_FAILED).
 *
 * API used by the other fleet modules and by `learn` (certification check): replay(entries, { registry?, blockedFreesSlot? }) -> ReplayResult
 *   { states, services, approvals, inProgress, init, unregistered }.
 */

export const STATES = ['not-started', 'discovery', 'baseline-ready', 'changes', 'validating', 'approved', 'rolled-out', 'certified', 'blocked'] as const;
export type FleetState = (typeof STATES)[number];
/** discovery..rolled-out: the states that occupy a slot (blocked too unless the policy frees it). */
export const IN_PROGRESS_STATES: readonly FleetState[] = ['discovery', 'baseline-ready', 'changes', 'validating', 'approved', 'rolled-out'];

export const isState = (v: unknown): v is FleetState => typeof v === 'string' && (STATES as readonly string[]).includes(v);

/** The legal `advance` transitions (SPEC 4.4). `finish` (rolled-out -> certified), `block` and `unblock` are separate events. */
export const ADVANCE_TRANSITIONS: Readonly<Record<string, readonly FleetState[]>> = {
  discovery: ['baseline-ready'],
  'baseline-ready': ['changes'],
  changes: ['validating'],
  validating: ['approved', 'changes'],
  approved: ['rolled-out', 'changes'],
};

/** The gate of an advance transition. */
export function gateOf(from: FleetState, to: FleetState): string | null {
  if (from === 'discovery' && to === 'baseline-ready') return 'G1';
  if (from === 'baseline-ready' && to === 'changes') return 'G2';
  if (from === 'changes' && to === 'validating') return 'G3';
  if (from === 'validating' && to === 'approved') return 'G6';
  if (from === 'approved' && to === 'rolled-out') return 'G7';
  if ((from === 'validating' || from === 'approved') && to === 'changes') return 'rework';
  if (from === 'rolled-out' && to === 'certified') return 'GC';
  return null;
}

export interface ApprovalRecord {
  seq: number;
  ts: string;
  actor: string;
  service: string;
  gate: string;
  role: string;
  scope: string;
  approver: string;
  approvalRef: string;
  decision: 'approved' | 'rejected';
  reasonCode: string | null;
  bindsTo: { kind: string; sha256: string } | null;
  /** Always false: an approval is an attestation by name recorded by an engineer, not an authenticated identity (SPEC 4.4). */
  identityVerified: false;
}

export interface AdvanceRecord {
  seq: number;
  ts: string;
  actor: string;
  fromState: FleetState;
  toState: FleetState;
  gate: string | null;
  baselineVerdict: string | null;
  testsGreenOld: boolean | null;
  testsGreenNew: boolean | null;
  compareVerdict: string | null;
  rollbackRehearsed: boolean | null;
  reasonCode: string | null;
}

export interface ServiceReplay {
  name: string;
  state: FleetState;
  /** ts of the last transition (start, advance, finish, block, unblock); null for not-started. */
  since: string | null;
  sinceSeq: number | null;
  ticket: string | null;
  startSeq: number | null;
  startActor: string | null;
  followedProposal: boolean | null;
  /** seq of the latest advance INTO `changes` (G2 or rework): approvals of G6, G7 and GC must be newer. */
  changesSeq: number | null;
  /** The state before the current `blocked`, else null. */
  blockedFrom: FleetState | null;
  /** Advance events in order. */
  advances: AdvanceRecord[];
  /** Approval records in order. */
  approvals: ApprovalRecord[];
  /** Actors that recorded the start and the advances (the "engineers" of the service, for separation of duties in self-recorded mode). */
  engineers: string[];
  finish: { seq: number; ts: string; dod: Record<string, string> } | null;
  /** seq of the last event of this service. */
  lastSeq: number | null;
}

export interface ReplayResult {
  states: Record<string, FleetState>;
  services: Record<string, ServiceReplay>;
  /** All approval records in ledger order. */
  approvals: ApprovalRecord[];
  /** Services occupying a slot, sorted by name. */
  inProgress: string[];
  init: { seq: number; ts: string; fleetId: string | null; fleetJsonSha256: string | null; serviceCount: number | null } | null;
  /** Services that have ledger entries but are not in the registry (only when a registry was given). */
  unregistered: string[];
}

export class ReplayError extends Error {
  readonly code = 'STATE_REPLAY_FAILED';
  constructor(readonly seq: number, readonly detail: string) {
    super(`state replay failed at seq ${seq}: ${detail}`);
    this.name = 'ReplayError';
  }
}

export interface ReplayOptions {
  registry?: FleetRegistry;
  /** Policy.blockedFreesSlot (default false: a blocked service still occupies its slot). */
  blockedFreesSlot?: boolean;
}

function emptyService(name: string): ServiceReplay {
  return {
    name, state: 'not-started', since: null, sinceSeq: null, ticket: null, startSeq: null, startActor: null, followedProposal: null,
    changesSeq: null, blockedFrom: null, advances: [], approvals: [], engineers: [], finish: null, lastSeq: null,
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

/** Replays verified entries. Throws ReplayError when the history is impossible. Does NOT verify the chain: do that first. */
export function replay(entries: readonly ChainEntry[], opts: ReplayOptions = {}): ReplayResult {
  const services = new Map<string, ServiceReplay>();
  const approvals: ApprovalRecord[] = [];
  let init: ReplayResult['init'] = null;
  const get = (name: string): ServiceReplay => {
    let s = services.get(name);
    if (!s) { s = emptyService(name); services.set(name, s); }
    return s;
  };
  for (const e of entries) {
    const fail = (detail: string): never => { throw new ReplayError(e.seq, detail); };
    if (e.seq === 1 && e.event !== 'fleet.init') fail('the ledger does not start with fleet.init');
    if (e.event === 'fleet.init') {
      if (init !== null || e.seq !== 1) fail('fleet.init must be the first and only init entry');
      init = { seq: e.seq, ts: e.ts, fleetId: str(e.data.fleetId), fleetJsonSha256: str(e.data.fleetJsonSha256), serviceCount: typeof e.data.serviceCount === 'number' ? e.data.serviceCount : null };
      continue;
    }
    if (typeof e.service !== 'string' || e.service === '') fail(`${e.event} has no service`);
    const svc = get(e.service as string);
    const d = e.data;
    switch (e.event) {
      case 'service.start': {
        if (svc.state !== 'not-started') fail('service.start for a service that is already started');
        svc.state = 'discovery';
        svc.ticket = str(d.ticket);
        svc.startSeq = e.seq;
        svc.startActor = e.actor;
        svc.followedProposal = bool(d.followedProposal);
        svc.engineers = [e.actor];
        break;
      }
      case 'approval.record': {
        if (svc.state === 'not-started') fail('approval.record for a service that is not started');
        const decision = d.decision === 'approved' || d.decision === 'rejected' ? d.decision : fail('approval.record has an unknown decision');
        const b = d.bindsTo;
        const bindsTo = b !== null && typeof b === 'object' && !Array.isArray(b) && typeof (b as Record<string, unknown>).kind === 'string' && typeof (b as Record<string, unknown>).sha256 === 'string'
          ? { kind: (b as Record<string, string>).kind!, sha256: (b as Record<string, string>).sha256! } : null;
        const rec: ApprovalRecord = {
          seq: e.seq, ts: e.ts, actor: e.actor, service: svc.name, gate: str(d.gate) ?? '', role: str(d.role) ?? '', scope: str(d.scope) ?? '',
          approver: str(d.approver) ?? '', approvalRef: str(d.approvalRef) ?? '', decision, reasonCode: str(d.reasonCode), bindsTo, identityVerified: false,
        };
        svc.approvals.push(rec);
        approvals.push(rec);
        break;
      }
      case 'service.advance': {
        const from = d.fromState;
        const to = d.toState;
        if (!isState(from) || !isState(to)) fail('service.advance has an unknown state');
        if (from !== svc.state) fail('service.advance does not start from the state the service is in');
        const allowed = ADVANCE_TRANSITIONS[from as string] ?? [];
        if (!allowed.includes(to as FleetState)) fail('service.advance is not a legal transition');
        svc.advances.push({
          seq: e.seq, ts: e.ts, actor: e.actor, fromState: from as FleetState, toState: to as FleetState, gate: str(d.gate),
          baselineVerdict: str(d.baselineVerdict), testsGreenOld: bool(d.testsGreenOld), testsGreenNew: bool(d.testsGreenNew),
          compareVerdict: str(d.compareVerdict), rollbackRehearsed: bool(d.rollbackRehearsed), reasonCode: str(d.reasonCode),
        });
        svc.state = to as FleetState;
        if (to === 'changes') svc.changesSeq = e.seq;
        if (!svc.engineers.includes(e.actor)) svc.engineers.push(e.actor);
        break;
      }
      case 'service.finish': {
        if (svc.state !== 'rolled-out') fail('service.finish for a service that is not rolled-out');
        if (d.fromState !== 'rolled-out' || d.toState !== 'certified') fail('service.finish has the wrong states');
        const dod: Record<string, string> = {};
        const raw = d.dod;
        if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string') dod[k] = v;
        svc.finish = { seq: e.seq, ts: e.ts, dod };
        svc.state = 'certified';
        break;
      }
      case 'service.block': {
        if (svc.state === 'not-started' || svc.state === 'certified' || svc.state === 'blocked') fail('service.block is not possible in this state');
        if (d.fromState !== svc.state || d.toState !== 'blocked') fail('service.block has the wrong states');
        svc.blockedFrom = svc.state;
        svc.state = 'blocked';
        break;
      }
      case 'service.unblock': {
        if (svc.state !== 'blocked' || svc.blockedFrom === null) fail('service.unblock for a service that is not blocked');
        if (d.fromState !== 'blocked' || d.toState !== svc.blockedFrom) fail('service.unblock does not return to the state before the block');
        svc.state = svc.blockedFrom as FleetState;
        svc.blockedFrom = null;
        break;
      }
      default:
        fail('unknown event');
    }
    if (e.event !== 'approval.record') { svc.since = e.ts; svc.sinceSeq = e.seq; }
    svc.lastSeq = e.seq;
  }
  const states: Record<string, FleetState> = {};
  const registered = new Set<string>();
  for (const s of opts.registry?.services ?? []) { registered.add(s.name); states[s.name] = 'not-started'; get(s.name); }
  const unregistered: string[] = [];
  for (const [name, s] of services) {
    states[name] = s.state;
    if (opts.registry && !registered.has(name)) unregistered.push(name);
  }
  const freesSlot = opts.blockedFreesSlot === true;
  const inProgress = [...services.values()]
    .filter((s) => IN_PROGRESS_STATES.includes(s.state) || (s.state === 'blocked' && !freesSlot))
    .map((s) => s.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    states,
    services: Object.fromEntries([...services.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    approvals,
    inProgress,
    init,
    unregistered: unregistered.sort(),
  };
}

export function isCertified(r: ReplayResult, name: string): boolean {
  return r.states[name] === 'certified';
}
