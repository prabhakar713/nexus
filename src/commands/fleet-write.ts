import type { CommandResult } from '../core/cmd.js';
import { sha256Hex } from '../core/canonical.js';
import { IDENTITY_VERIFIED } from '../core/roles.js';
import type { ChainEntry, NewEntry } from '../core/hashchain.js';
import { readRegistry, replayOrRefuse, requireFleetOutsideServices, withDeps, type FleetDeps } from '../fleet/context.js';
import { dodRecord } from '../fleet/dod.js';
import { readCompareFile, readScenariosHash } from '../fleet/evidence.js';
import { appendUnderLock, LEDGER_FILE } from '../fleet/ledger.js';
import { computeNext } from '../fleet/next.js';
import {
  actorOf, checkApprovalRef, checkName, checkNa, checkReasonCode, checkRole, checkScope, checkState, checkTicket, evaluateAdvance, evaluateFinish, findService, flagsOf,
  gatherEvidence, labelRejected, outsideService, requireActorRole, type EvidenceFlags,
} from '../fleet/prepare.js';
import { approvalSpec } from '../fleet/gates.js';
import { guarded, parseInstant, Refusal } from '../fleet/refusal.js';
import { effectiveCap, type FleetRegistry } from '../fleet/registry.js';
import { isCertified, type FleetState, type ReplayResult } from '../fleet/replay.js';
import { resolveFleetDir } from './fleet-read.js';

/**
 * State-changing fleet commands (T44, SPEC 4.4 and 4.5): init, start, approve, advance, finish, block, unblock. Pure handlers: no commander, no printing,
 * no process.exit. A refusal exits 2 with a machine code and writes NOTHING (the ledger is only appended under `ledger.lock`, after the chain was verified and
 * the whole check was re-run on the replayed state inside the lock). Nothing here ever writes inside a service repository.
 *
 * Who may do what (policy.approvalMode):
 *  - recorded-by-engineer (default): the ACTOR is an engineer from roles.engineer and records what the APPROVER (a different person when separationOfDuties) attested.
 *  - self-recorded: the approver runs `approve`/`unblock` as themselves (actor == approver); separationOfDuties then means the approver is not an engineer of that service.
 * Approvals are attestations by name: every output carries identityVerified false.
 */

const KIND = 'nexus-fleet-refusal';
const WRITE_KIND = 'nexus-fleet-write';

export interface WriteBase { fleet: string | undefined; actor?: string | undefined; now?: string | undefined }

interface Warning { code: string; detail: string }

function writeResult(service: string | null, entry: ChainEntry, state: FleetState | null, warnings: Warning[]): CommandResult {
  return {
    exitCode: 0,
    stdout: { schema: 1, kind: WRITE_KIND, service, event: entry.event, seq: entry.seq, hash: entry.hash, state, identityVerified: IDENTITY_VERIFIED, warnings },
  };
}

interface Planned { entry: NewEntry; warnings?: Warning[] }

/** The common write path: registry, location check, lock, verified chain, replay inside the lock, one appended entry, the state after it. */
function appendOne(
  deps: FleetDeps, base: WriteBase, serviceName: string | null,
  build: (ctx: { registry: FleetRegistry; dir: string; replay: ReplayResult; entries: readonly ChainEntry[]; actor: string; ts: string }) => Planned,
  opts: { genesis?: boolean } = {},
): CommandResult {
  const actor = actorOf(base.actor);
  const ts = parseInstant(base.now, '--now', deps.clock);
  const dir = resolveFleetDir(base.fleet);
  const { registry } = readRegistry(dir, deps.fs);
  requireFleetOutsideServices(dir, registry);
  let warnings: Warning[] = [];
  let parsedBefore: readonly ChainEntry[] = [];
  const out = appendUnderLock(dir, {
    fs: deps.fs,
    allowGenesis: opts.genesis === true,
    plan: (loaded) => {
      parsedBefore = loaded.verify.parsed;
      const replay = opts.genesis === true ? emptyReplay() : replayOrRefuse(loaded.verify.parsed, registry);
      const planned = build({ registry, dir, replay, entries: loaded.verify.parsed, actor, ts });
      warnings = planned.warnings ?? [];
      return { entries: [planned.entry] };
    },
  });
  const entry = out.appended[0]!;
  let state: FleetState | null = null;
  if (serviceName !== null) state = replayOrRefuse([...parsedBefore, ...out.appended], registry).states[serviceName] ?? null;
  return writeResult(serviceName, entry, state, warnings);
}

function emptyReplay(): ReplayResult {
  return { states: {}, services: {}, approvals: [], inProgress: [], init: null, unregistered: [] };
}

/* ----------------------------------------- init ----------------------------------------- */

export type FleetInitArgs = WriteBase;

export function runFleetInit(args: FleetInitArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const dir = resolveFleetDir(args.fleet);
    const { registry, fleetJsonSha256 } = readRegistry(dir, deps.fs);
    requireFleetOutsideServices(dir, registry);
    return appendOne(deps, args, null, (ctx) => {
      if (ctx.entries.length > 0) throw new Refusal('ALREADY_INITIALISED', `${LEDGER_FILE} already has entries: a fleet is initialised once`);
      return {
        entry: {
          ts: ctx.ts, actor: ctx.actor, event: 'fleet.init', service: null,
          data: { fleetId: registry.fleetId, fleetJsonSha256, serviceCount: registry.services.length },
        },
      };
    }, { genesis: true });
  });
}

/* ----------------------------------------- start ---------------------------------------- */

export interface FleetStartArgs extends WriteBase {
  service: string;
  ticket: string | undefined;
  allowParallel?: boolean | undefined;
  reasonCode?: string | undefined;
  approver?: string | undefined;
  approvalRef?: string | undefined;
}

/** Applies the approver rules of the policy (see the module comment). `engineers` are the actors already recorded for the service. */
function checkApprover(registry: FleetRegistry, actor: string, approver: string, role: string, engineers: readonly string[]): void {
  if (!((registry.roles as Record<string, string[] | undefined>)[role] ?? []).includes(approver)) throw new Refusal('APPROVER_ROLE', `the approver is not listed in roles.${role} of fleet.json`);
  if (registry.policy.approvalMode === 'self-recorded') {
    if (approver !== actor) throw new Refusal('ACTOR_ROLE', 'policy.approvalMode is self-recorded: the approver must run the command as themselves (--actor)');
    if (registry.policy.separationOfDuties && engineers.includes(approver)) throw new Refusal('SEPARATION_OF_DUTIES', 'the approver worked on this service as an engineer');
  } else if (registry.policy.separationOfDuties && approver === actor) {
    throw new Refusal('SEPARATION_OF_DUTIES', 'the approver and the actor are the same person');
  }
}

function requireActor(registry: FleetRegistry, actor: string, asApprover?: { approver: string; role: string }): void {
  if (asApprover !== undefined && registry.policy.approvalMode === 'self-recorded') return; // the approver is the actor; checkApprover validates the role
  requireActorRole(registry, actor);
}

export function runFleetStart(args: FleetStartArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const ticket = checkTicket(args.ticket);
    const reasonCode = checkReasonCode(args.reasonCode);
    const approver = checkName(args.approver, '--approver', false);
    const approvalRef = args.approvalRef === undefined ? undefined : checkApprovalRef(args.approvalRef);
    return appendOne(deps, args, args.service, (ctx) => {
      const service = findService(ctx.registry, args.service);
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      requireActorRole(ctx.registry, ctx.actor);
      if (state === 'certified') throw new Refusal('ALREADY_CERTIFIED', 'the service is already certified');
      if (state !== 'not-started') throw new Refusal('ALREADY_STARTED', `the service is already started (${state})`, { state });
      if (ctx.registry.policy.requireDependenciesCertified) {
        const pending = service.dependsOn.filter((d) => !isCertified(ctx.replay, d)).sort();
        if (pending.length > 0) throw new Refusal('DEPENDENCY_NOT_CERTIFIED', `dependencies not certified: ${pending.join(', ')}`, { dependencies: pending });
      }
      const policy = ctx.registry.policy;
      const busy = ctx.replay.inProgress;
      const data: Record<string, unknown> = { ticket, fromMajor: service.from, toMajor: 24, toState: 'discovery', followedProposal: false };
      const flagGiven = args.allowParallel === true;
      if (flagGiven && !policy.allowParallel) throw new Refusal('PARALLEL_NOT_ALLOWED', 'policy.allowParallel is false: the flag cannot override the policy');
      if (busy.length > 0) {
        const first = busy[0]!;
        if (!policy.allowParallel || busy.length >= effectiveCap(policy)) {
          throw new Refusal('MAX_IN_PROGRESS', `${first} is ${ctx.replay.states[first]}; policy maxInProgress is ${effectiveCap(policy)}`, { service: first, state: ctx.replay.states[first], maxInProgress: effectiveCap(policy) });
        }
        if (!flagGiven) throw new Refusal('PARALLEL_FLAG_REQUIRED', 'another service is in progress: starting in parallel needs --allow-parallel --reason-code --approver --approval-ref', { service: first });
        if (reasonCode === undefined || approver === undefined || approvalRef === undefined) throw new Refusal('PARALLEL_FLAG_REQUIRED', '--allow-parallel needs --reason-code, --approver and --approval-ref');
        checkApprover(ctx.registry, ctx.actor, approver, 'service-owner', []);
        data.parallel = true;
        data.reasonCode = reasonCode;
        data.approver = approver;
        data.approvalRef = approvalRef;
      }
      const proposal = computeNext(ctx.registry, ctx.replay).proposal;
      data.followedProposal = proposal === service.name;
      const warnings: Warning[] = proposal !== null && proposal !== service.name ? [{ code: 'NOT_PROPOSED', detail: `proposed: ${proposal}` }] : [];
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'service.start', service: service.name, data }, warnings };
    });
  });
}

/* ---------------------------------------- approve --------------------------------------- */

export interface FleetApproveArgs extends WriteBase, EvidenceFlags {
  service: string;
  role: string | undefined;
  scope: string | undefined;
  approver: string | undefined;
  approvalRef: string | undefined;
  decision?: string | undefined;
  reasonCode?: string | undefined;
}

export function runFleetApprove(args: FleetApproveArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const role = checkRole(args.role);
    const scope = checkScope(args.scope);
    const approver = checkName(args.approver, '--approver')!;
    const approvalRef = checkApprovalRef(args.approvalRef);
    const decision = args.decision ?? 'approved';
    if (decision !== 'approved' && decision !== 'rejected') throw labelRejected('--decision', 'must be approved or rejected');
    const reasonCode = checkReasonCode(args.reasonCode, '--reason-code', decision === 'rejected');
    const spec = approvalSpec(role, scope);
    if (spec === undefined) throw labelRejected('--role/--scope', 'is not a known approval (see the role and scope pairs of the fleet gates)');
    return appendOne(deps, args, args.service, (ctx) => {
      const service = findService(ctx.registry, args.service);
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      if (state === 'not-started') throw new Refusal('ILLEGAL_TRANSITION', 'the service is not started: use `fleet start` first', { state });
      if (state === 'certified') throw new Refusal('ALREADY_CERTIFIED', 'the service is already certified');
      requireActor(ctx.registry, ctx.actor, { approver, role });
      checkApprover(ctx.registry, ctx.actor, approver, role, ctx.replay.services[service.name]?.engineers ?? []);
      let bindsTo: { kind: string; sha256: string };
      if (scope === 'scenarios') {
        if (args.evidence === undefined) throw new Refusal('EVIDENCE_REQUIRED', 'a scenarios approval is bound to the scenarios file: pass --evidence');
        const dirAbs = outsideService(ctx.dir, service, args.evidence, '--evidence');
        const h = readScenariosHash(dirAbs, deps.fs);
        if (!h.ok) throw new Refusal('EVIDENCE_REQUIRED', 'baseline/scenarios.json is missing or unreadable in the evidence folder');
        bindsTo = { kind: 'scenarios-sha256', sha256: h.sha256 };
      } else if (scope === 'compare') {
        if (args.compareFile === undefined) throw new Refusal('EVIDENCE_REQUIRED', 'a compare approval is bound to the compare output: pass --compare-file');
        const c = readCompareFile(outsideService(ctx.dir, service, args.compareFile, '--compare-file'), deps.fs);
        if (!c.ok) throw new Refusal('EVIDENCE_REQUIRED', `the compare file is ${c.reason === 'INVALID' ? 'not a nexus-compare document' : 'missing or unreadable'}`);
        bindsTo = { kind: 'compare-sha256', sha256: c.sha256 };
      } else {
        bindsTo = { kind: 'label-sha256', sha256: sha256Hex(`${service.name}|${scope}|${approvalRef}`) };
      }
      const data: Record<string, unknown> = { gate: spec.gate, role, scope, approver, approvalRef, decision, ...(decision === 'rejected' ? { reasonCode } : {}), bindsTo };
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'approval.record', service: service.name, data } };
    });
  });
}

/* ---------------------------------------- advance --------------------------------------- */

export interface FleetAdvanceArgs extends WriteBase, EvidenceFlags {
  service: string;
  to: string | undefined;
  reasonCode?: string | undefined;
}

export function runFleetAdvance(args: FleetAdvanceArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, async () => {
    const deps = withDeps(partial);
    const to = checkState(args.to);
    const reasonCode = checkReasonCode(args.reasonCode);
    const dir = resolveFleetDir(args.fleet);
    const { registry } = readRegistry(dir, deps.fs);
    const service = findService(registry, args.service);
    // Evidence is gathered before the lock (the baseline check may take time); every decision is re-made on the replayed state inside the lock.
    const ev = await gatherEvidence(deps, dir, service, to, args);
    return appendOne(deps, args, service.name, (ctx) => {
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      const svc = ctx.replay.services[service.name];
      requireActorRole(ctx.registry, ctx.actor);
      if (svc === undefined) throw new Refusal('ILLEGAL_TRANSITION', 'the service is not started: use `fleet start`', { from: state, to });
      const t = evaluateAdvance(service, svc, state, to, flagsOf(args), ev, reasonCode);
      if (t.gate === 'G1' && !ev.evidenceGiven) throw new Refusal('EVIDENCE_REQUIRED', 'advancing to baseline-ready runs the baseline check: pass --evidence');
      if (t.missing.length > 0) throw new Refusal('GATE_NOT_MET', `the ${t.gate} gate is not met (${t.missing.length} requirement${t.missing.length === 1 ? '' : 's'})`, { gate: t.gate, from: state, to, missing: t.missing });
      const data: Record<string, unknown> = { fromState: state, toState: to, gate: t.gate, ...t.record };
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'service.advance', service: service.name, data } };
    });
  });
}

/* ----------------------------------------- finish --------------------------------------- */

export interface FleetFinishArgs extends WriteBase {
  service: string;
  evidence?: string | undefined;
  na?: string[] | undefined;
  reasonCode?: string | undefined;
}

export function runFleetFinish(args: FleetFinishArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, async () => {
    const deps = withDeps(partial);
    const reasonCode = checkReasonCode(args.reasonCode);
    const na = checkNa(args.na, reasonCode);
    const dir = resolveFleetDir(args.fleet);
    const { registry } = readRegistry(dir, deps.fs);
    const service = findService(registry, args.service);
    const ev = await gatherEvidence(deps, dir, service, 'certified', { evidence: args.evidence });
    return appendOne(deps, args, service.name, (ctx) => {
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      const svc = ctx.replay.services[service.name];
      requireActorRole(ctx.registry, ctx.actor);
      if (state !== 'rolled-out' || svc === undefined) {
        const preview = svc !== undefined ? evaluateFinish(service, svc, ev, na).unmet.map((i) => ({ id: i.id, code: i.code })) : [];
        throw new Refusal('STATE_NOT_ROLLED_OUT', `only a rolled-out service can be certified (state: ${state})`, { state, wouldBeUnmet: preview });
      }
      if (!ev.evidenceGiven) throw new Refusal('EVIDENCE_REQUIRED', 'finish checks DOD-07 and DOD-08 in the evidence folder: pass --evidence');
      const f = evaluateFinish(service, svc, ev, na);
      if (f.unmet.length > 0) {
        throw new Refusal('DOD_NOT_MET', `${f.unmet.length} definition-of-done item${f.unmet.length === 1 ? ' is' : 's are'} not met`, {
          unmet: f.unmet.map((i) => ({ id: i.id, code: i.code, detail: i.detail })), missing: f.gate,
        });
      }
      if (f.gate.length > 0) throw new Refusal('GATE_NOT_MET', 'the GC gate is not met', { gate: 'GC', from: state, to: 'certified', missing: f.gate });
      const data: Record<string, unknown> = { fromState: 'rolled-out', toState: 'certified', dod: dodRecord(f.items) };
      if (na.size > 0 && reasonCode !== undefined) data.naReasons = Object.fromEntries([...na].sort().map((id) => [id, reasonCode]));
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'service.finish', service: service.name, data } };
    });
  });
}

/* ------------------------------------- block / unblock ---------------------------------- */

export interface FleetBlockArgs extends WriteBase { service: string; reasonCode: string | undefined }

export function runFleetBlock(args: FleetBlockArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const reasonCode = checkReasonCode(args.reasonCode, '--reason-code', true)!;
    return appendOne(deps, args, args.service, (ctx) => {
      const service = findService(ctx.registry, args.service);
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      requireActorRole(ctx.registry, ctx.actor);
      if (state === 'certified') throw new Refusal('ALREADY_CERTIFIED', 'a certified service cannot be blocked');
      if (state === 'not-started') throw new Refusal('ILLEGAL_TRANSITION', 'a service that is not started cannot be blocked', { state });
      if (state === 'blocked') throw new Refusal('ILLEGAL_TRANSITION', 'the service is already blocked', { state });
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'service.block', service: service.name, data: { fromState: state, toState: 'blocked', reasonCode } } };
    });
  });
}

export interface FleetUnblockArgs extends WriteBase { service: string; approver: string | undefined; approvalRef: string | undefined }

export function runFleetUnblock(args: FleetUnblockArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const approver = checkName(args.approver, '--approver')!;
    const approvalRef = checkApprovalRef(args.approvalRef);
    return appendOne(deps, args, args.service, (ctx) => {
      const service = findService(ctx.registry, args.service);
      const svc = ctx.replay.services[service.name];
      const state: FleetState = ctx.replay.states[service.name] ?? 'not-started';
      requireActor(ctx.registry, ctx.actor, { approver, role: 'service-owner' });
      if (state !== 'blocked' || svc === undefined || svc.blockedFrom === null) throw new Refusal('ILLEGAL_TRANSITION', 'the service is not blocked', { state });
      checkApprover(ctx.registry, ctx.actor, approver, 'service-owner', svc.engineers);
      if (ctx.registry.policy.blockedFreesSlot) {
        const others = ctx.replay.inProgress.filter((n) => n !== service.name);
        if (others.length >= effectiveCap(ctx.registry.policy)) throw new Refusal('MAX_IN_PROGRESS', `${others[0]} is in progress and took the slot while this service was blocked`, { service: others[0] });
      }
      return { entry: { ts: ctx.ts, actor: ctx.actor, event: 'service.unblock', service: service.name, data: { fromState: 'blocked', toState: svc.blockedFrom, approver, approvalRef } } };
    });
  });
}