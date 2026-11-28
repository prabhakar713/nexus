import path from 'node:path';
import { isInside } from '../core/inside.js';
import { isApprovalRef, isFleetRole, isName, isReasonCode, isTicket, resolveActor } from '../core/roles.js';
import { deriveDod, DOD_IDS, NA_ALLOWED, unmetDod, type DodItem } from './dod.js';
import { readCompareFile, readOutcomesForDod, readRuns, readScenariosHash } from './evidence.js';
import { evaluateGate, illegalAdvance, NO_EVIDENCE, type GateEvidence, type GateFlags, type GateResult, type Missing } from './gates.js';
import type { FleetDeps } from './context.js';
import { Refusal } from './refusal.js';
import { serviceDir, type FleetRegistry, type FleetService } from './registry.js';
import { isState, type FleetState, type ServiceReplay } from './replay.js';

/**
 * Argument validation and evidence gathering shared by the fleet commands (T44). Every flag value is checked against its label regex BEFORE anything is read
 * or written; a rejected value is never echoed (LABEL_REJECTED names the flag only).
 */

export const SCOPE_RE = /^[a-z][a-z0-9-]{0,39}$/;

export function labelRejected(flag: string, why: string): Refusal {
  return new Refusal('LABEL_REJECTED', `${flag} ${why}`);
}

export function checkTicket(v: string | undefined, flag = '--ticket'): string {
  if (v === undefined) throw labelRejected(flag, 'is required');
  if (!isTicket(v)) throw labelRejected(flag, 'must match ^[A-Za-z0-9._:-]{1,64}$');
  return v;
}
export function checkApprovalRef(v: string | undefined, flag = '--approval-ref'): string {
  if (v === undefined) throw labelRejected(flag, 'is required');
  if (!isApprovalRef(v)) throw labelRejected(flag, 'must match ^[A-Za-z0-9._:-]{1,64}$');
  return v;
}
export function checkReasonCode(v: string | undefined, flag = '--reason-code', required = false): string | undefined {
  if (v === undefined) { if (required) throw labelRejected(flag, 'is required'); return undefined; }
  if (!isReasonCode(v)) throw labelRejected(flag, 'must match ^[A-Z0-9_]{3,40}$');
  return v;
}
export function checkName(v: string | undefined, flag: string, required = true): string | undefined {
  if (v === undefined) { if (required) throw labelRejected(flag, 'is required'); return undefined; }
  if (!isName(v)) throw labelRejected(flag, 'must match ^[A-Za-z0-9._@-]{1,64}$');
  return v;
}
export function checkRole(v: string | undefined): string {
  if (v === undefined) throw labelRejected('--role', 'is required');
  if (!isFleetRole(v)) throw labelRejected('--role', 'must be one of engineer, domain-owner, service-owner, qa, security, release-manager, operations');
  return v;
}
export function checkScope(v: string | undefined): string {
  if (v === undefined) throw labelRejected('--scope', 'is required');
  if (!SCOPE_RE.test(v)) throw labelRejected('--scope', 'must match ^[a-z][a-z0-9-]{0,39}$');
  return v;
}
export function checkState(v: string | undefined, flag = '--to'): FleetState {
  if (v === undefined) throw labelRejected(flag, 'is required');
  if (!isState(v)) throw labelRejected(flag, 'must be a state name (discovery, baseline-ready, changes, validating, approved, rolled-out, certified)');
  return v;
}

/** The actor: --actor, else NEXUS_ACTOR, else the OS user; validated as a name. */
export function actorOf(explicit: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const a = resolveActor(explicit, env);
  if (!isName(a)) throw labelRejected('--actor', 'must match ^[A-Za-z0-9._@-]{1,64}$ (set NEXUS_ACTOR to a valid name)');
  return a;
}

/** `--na` values: only DOD-09 and DOD-10 may be declared not applicable, and then --reason-code is required. */
export function checkNa(na: string[] | undefined, reasonCode: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const id of na ?? []) {
    if (!(DOD_IDS as readonly string[]).includes(id) || !(NA_ALLOWED as readonly string[]).includes(id)) throw labelRejected('--na', 'accepts only DOD-09 and DOD-10');
    out.add(id);
  }
  if (out.size > 0 && reasonCode === undefined) throw labelRejected('--reason-code', 'is required with --na');
  return out;
}

export function findService(registry: FleetRegistry, name: string): FleetService {
  const s = registry.services.find((x) => x.name === name);
  if (s === undefined) throw new Refusal('UNKNOWN_SERVICE', 'the service is not in fleet.json');
  return s;
}

export function requireActorRole(registry: FleetRegistry, actor: string): void {
  if (!(registry.roles.engineer ?? []).includes(actor)) throw new Refusal('ACTOR_ROLE', 'the actor is not listed in roles.engineer of fleet.json');
}

export interface EvidenceFlags {
  evidence?: string | undefined;
  compareFile?: string | undefined;
  testsGreenOld?: boolean | undefined;
  testsGreenNew?: boolean | undefined;
  acceptDifferences?: boolean | undefined;
  rollbackRehearsed?: boolean | undefined;
}

export function flagsOf(f: EvidenceFlags): GateFlags {
  return { testsGreenOld: f.testsGreenOld === true, testsGreenNew: f.testsGreenNew === true, acceptDifferences: f.acceptDifferences === true, rollbackRehearsed: f.rollbackRehearsed === true };
}

/** Evidence and compare file must be outside the service directory (read-only inputs, SPEC 4.9 rule 5). Returns the absolute path. */
export function outsideService(fleetDir: string, service: FleetService, p: string, flag: string): string {
  const abs = path.resolve(p);
  if (isInside(serviceDir(fleetDir, service), abs)) throw new Refusal('EVIDENCE_INSIDE_PROJECT', `${flag} is inside the service directory: evidence must live outside every service repository`);
  return abs;
}

/**
 * Gathers the facts the transition needs. `target` is the state the operator wants (advance/gate), or 'certified' for finish.
 * Never throws for missing or invalid evidence (those become unmet requirements); throws a Refusal only for EVIDENCE_INSIDE_PROJECT and a missing evidence folder.
 */
export async function gatherEvidence(
  deps: FleetDeps, fleetDir: string, service: FleetService, target: FleetState, flags: EvidenceFlags,
): Promise<GateEvidence> {
  let evidenceDir: string | null = null;
  if (flags.evidence !== undefined) {
    evidenceDir = outsideService(fleetDir, service, flags.evidence, '--evidence');
    if (!deps.fs.existsSync(evidenceDir)) throw new Refusal('EVIDENCE_REQUIRED', '--evidence is not an existing folder');
  }
  let compare: GateEvidence['compare'] = null;
  if (flags.compareFile !== undefined) {
    const abs = outsideService(fleetDir, service, flags.compareFile, '--compare-file');
    compare = readCompareFile(abs, deps.fs);
  }
  const ev: GateEvidence = { ...NO_EVIDENCE, evidenceGiven: evidenceDir !== null, compare };
  if (evidenceDir !== null && (target === 'baseline-ready' || target === 'certified')) {
    try {
      ev.baseline = await deps.baseline({ serviceDir: serviceDir(fleetDir, service), evidenceDir });
    } catch {
      // Fail closed: a port that throws is a baseline check that did not run. The message is never copied (it could carry paths or text).
      ev.baseline = { available: false, reason: 'baseline check unavailable' };
    }
    ev.scenarios = readScenariosHash(evidenceDir, deps.fs);
  }
  if (evidenceDir !== null && target === 'certified') {
    ev.runs = readRuns(evidenceDir, deps.fs);
    ev.outcomes = readOutcomesForDod(evidenceDir, deps.fs);
  }
  return ev;
}

export interface TransitionEvaluation extends GateResult { from: FleetState; to: FleetState }

/** Legality (ILLEGAL_TRANSITION refusal) then the gate. The rework transition also needs --reason-code. */
export function evaluateAdvance(
  service: FleetService, svc: ServiceReplay, state: FleetState, to: FleetState, flags: GateFlags, ev: GateEvidence, reasonCode: string | undefined,
): TransitionEvaluation {
  const why = illegalAdvance(state, to);
  if (why !== null) throw new Refusal('ILLEGAL_TRANSITION', why, { from: state, to });
  const result = evaluateGate(state, to, { service, svc, flags, ev });
  if (result.gate === 'rework') {
    if (reasonCode === undefined) result.missing.push({ code: 'REASON_CODE_REQUIRED', detail: '--reason-code' });
    else result.record.reasonCode = reasonCode;
  }
  return { ...result, from: state, to };
}

export interface FinishEvaluation { gate: Missing[]; items: DodItem[]; unmet: DodItem[] }

/** GC approval and the ten definition-of-done items at the end of the service's history. */
export function evaluateFinish(service: FleetService, svc: ServiceReplay, ev: GateEvidence, na: ReadonlySet<string>): FinishEvaluation {
  const g = evaluateGate('rolled-out', 'certified', { service, svc, flags: { testsGreenOld: false, testsGreenNew: false, acceptDifferences: false, rollbackRehearsed: false }, ev });
  const items = deriveDod(svc, ev, na);
  return { gate: g.missing, items, unmet: unmetDod(items) };
}
