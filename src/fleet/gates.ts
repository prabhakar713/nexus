import type { BaselineCheckResult } from './ports.js';
import type { CompareRead, OutcomesRead, RunsRead } from './evidence.js';
import type { FleetService } from './registry.js';
import { ADVANCE_TRANSITIONS, gateOf, type ApprovalRecord, type FleetState, type ServiceReplay } from './replay.js';

/**
 * Gates and approval validity of the fleet state machine (T44, SPEC 4.4). Pure: every fact a gate needs (baseline verdict, scenarios hash, compare file, flags)
 * is gathered by the caller into a GateEvidence first, so the same evaluation runs in `gate` (read-only), in `advance` and `finish` (inside the ledger lock) and
 * in `status` (without evidence).
 *
 * An approval is VALID for a gate when its latest record for the same (role, scope) is `approved`, was recorded after the service's latest `service.start`,
 * and (G6, G7, GC) after the latest transition into `changes` (rework voids older approvals). A later `rejected` record for the same (role, scope) blocks the gate
 * until a later `approved`. A hash-bound approval (scenarios-sha256, compare-sha256) is STALE when the evidence it was bound to has changed since.
 * Approvals are attestations by name, not authentication (identityVerified is false everywhere).
 */

export interface Missing { code: string; detail: string }

export interface ApprovalSpec { gate: string; role: string; scope: string; afterChanges: boolean; optional?: boolean }

/** Every (role, scope) pair `fleet approve` accepts (SPEC 4.4 plus the optional approvals required by DOD-09/10). */
export const APPROVAL_SPECS: readonly ApprovalSpec[] = [
  { gate: 'G1', role: 'domain-owner', scope: 'scenarios', afterChanges: false },
  { gate: 'G2', role: 'service-owner', scope: 'plan', afterChanges: false },
  { gate: 'G6', role: 'domain-owner', scope: 'compare', afterChanges: true },
  { gate: 'G6', role: 'qa', scope: 'test-green', afterChanges: true },
  { gate: 'G6', role: 'security', scope: 'security-review', afterChanges: true },
  { gate: 'G7', role: 'release-manager', scope: 'rollback', afterChanges: true },
  { gate: 'G7', role: 'operations', scope: 'rollout', afterChanges: true },
  { gate: 'GC', role: 'service-owner', scope: 'certification', afterChanges: true },
  { gate: 'optional', role: 'service-owner', scope: 'dependencies', afterChanges: false, optional: true },
  { gate: 'optional', role: 'security', scope: 'dependencies', afterChanges: false, optional: true },
  { gate: 'optional', role: 'security', scope: 'certs', afterChanges: false, optional: true },
];

export function approvalSpec(role: string, scope: string): ApprovalSpec | undefined {
  return APPROVAL_SPECS.find((s) => s.role === role && s.scope === scope);
}

export type ApprovalStatus =
  | { status: 'valid'; record: ApprovalRecord }
  | { status: 'missing' }
  | { status: 'rejected'; record: ApprovalRecord }
  | { status: 'void'; record: ApprovalRecord };

/** The state of the (role, scope) approval of a service as of the end of its replayed history. */
export function approvalStatus(svc: ServiceReplay, role: string, scope: string, afterChanges: boolean): ApprovalStatus {
  const after = svc.startSeq ?? 0;
  let latest: ApprovalRecord | undefined;
  for (const a of svc.approvals) if (a.seq > after && a.role === role && a.scope === scope) latest = a;
  if (latest === undefined) return { status: 'missing' };
  if (latest.decision === 'rejected') return { status: 'rejected', record: latest };
  if (afterChanges && (svc.changesSeq === null || latest.seq < svc.changesSeq)) return { status: 'void', record: latest };
  return { status: 'valid', record: latest };
}

/** Facts gathered for a gate evaluation. Anything null/absent means "not provided". */
export interface GateEvidence {
  /** True when --evidence was given. */
  evidenceGiven: boolean;
  scenarios: { ok: true; sha256: string } | { ok: false; reason: string } | null;
  baseline: BaselineCheckResult | null;
  compare: CompareRead | null;
  runs: RunsRead | null;
  outcomes: OutcomesRead | null;
}

export const NO_EVIDENCE: GateEvidence = { evidenceGiven: false, scenarios: null, baseline: null, compare: null, runs: null, outcomes: null };

export interface GateFlags {
  testsGreenOld: boolean;
  testsGreenNew: boolean;
  acceptDifferences: boolean;
  rollbackRehearsed: boolean;
}

export const NO_FLAGS: GateFlags = { testsGreenOld: false, testsGreenNew: false, acceptDifferences: false, rollbackRehearsed: false };

export interface GateContext {
  service: FleetService;
  svc: ServiceReplay;
  flags: GateFlags;
  ev: GateEvidence;
}

export interface GateResult { gate: string; missing: Missing[]; /** Values the entry records (baselineVerdict, compareVerdict, ...). */ record: Record<string, unknown> }

/** Checks one required approval and appends what is wrong to `missing`. `bound` is the current hash a hash-bound approval must still match. */
function requireApproval(ctx: GateContext, missing: Missing[], role: string, scope: string, bound?: { kind: string; sha256: string | null }): void {
  const spec = approvalSpec(role, scope);
  const st = approvalStatus(ctx.svc, role, scope, spec?.afterChanges ?? false);
  const id = `${role}/${scope}`;
  if (st.status === 'missing') missing.push({ code: 'APPROVAL_MISSING', detail: id });
  else if (st.status === 'rejected') missing.push({ code: 'APPROVAL_REJECTED', detail: id });
  else if (st.status === 'void') missing.push({ code: 'APPROVAL_VOID', detail: `${id} (recorded before the latest rework or entry into changes)` });
  else if (bound && bound.sha256 !== null && st.record.bindsTo?.kind === bound.kind && st.record.bindsTo.sha256 !== bound.sha256) {
    missing.push({ code: 'APPROVAL_STALE', detail: `${id} is bound to ${bound.kind.replace('-sha256', '')} that changed after the approval` });
  }
}

/** The compare verdict an advance records: CLEAN, ACCEPTED (differences reviewed, nothing unmeasured) or null. */
export function compareVerdictOf(compare: CompareRead | null, accept: boolean): 'CLEAN' | 'ACCEPTED' | null {
  if (compare === null || !compare.ok) return null;
  if (compare.verdict === 'CLEAN') return 'CLEAN';
  if (compare.verdict === 'FINDINGS' && compare.complete && accept) return 'ACCEPTED';
  return null;
}

/**
 * Evaluates the gate of the transition `from -> to` for the service (legality is checked elsewhere: see legalAdvance).
 * Returns the unmet requirements (empty = met) and the values the ledger entry must record.
 */
export function evaluateGate(from: FleetState, to: FleetState, ctx: GateContext): GateResult {
  const gate = gateOf(from, to) ?? 'none';
  const missing: Missing[] = [];
  const record: Record<string, unknown> = {};
  const ev = ctx.ev;
  if (gate === 'G1') {
    if (!ev.evidenceGiven) missing.push({ code: 'EVIDENCE_REQUIRED', detail: '--evidence' });
    else {
      const b = ev.baseline;
      if (b === null || !b.available) missing.push({ code: 'BASELINE_CHECK_UNAVAILABLE', detail: b !== null && !b.available ? b.reason : 'baseline check unavailable' });
      else if (b.verdict !== 'READY' || !b.complete) {
        missing.push({ code: 'BASELINE_NOT_READY', detail: b.verdict === 'READY' ? 'READY but incomplete' : 'NOT_READY' });
        for (const u of b.unmet) missing.push({ code: u.code ?? 'BASELINE_UNMET', detail: u.id });
      } else record.baselineVerdict = 'READY';
      const sc = ev.scenarios;
      if (sc === null || !sc.ok) missing.push({ code: 'EVIDENCE_REQUIRED', detail: 'baseline/scenarios.json' });
      requireApproval(ctx, missing, 'domain-owner', 'scenarios', { kind: 'scenarios-sha256', sha256: sc !== null && sc.ok ? sc.sha256 : null });
    }
  } else if (gate === 'G2') {
    requireApproval(ctx, missing, 'service-owner', 'plan');
  } else if (gate === 'G6') {
    if (!ctx.flags.testsGreenOld) missing.push({ code: 'TESTS_NOT_GREEN', detail: 'old Node: pass --tests-green-old' });
    if (!ctx.flags.testsGreenNew) missing.push({ code: 'TESTS_NOT_GREEN', detail: 'Node 24: pass --tests-green-new' });
    const cmp = ev.compare;
    if (cmp === null) missing.push({ code: 'COMPARE_REQUIRED', detail: '--compare-file' });
    else if (!cmp.ok) missing.push({ code: 'COMPARE_INVALID', detail: cmp.reason });
    else if (cmp.verdict === 'CLEAN') record.compareVerdict = 'CLEAN';
    else if (cmp.verdict === 'FINDINGS') {
      if (!cmp.complete) missing.push({ code: 'COMPARE_INCOMPLETE', detail: 'FINDINGS with unmeasured scenarios cannot be accepted: run the missing replays' });
      else if (!ctx.flags.acceptDifferences) missing.push({ code: 'COMPARE_NOT_CLEAN', detail: 'FINDINGS: review them, then pass --accept-differences' });
      else record.compareVerdict = 'ACCEPTED';
    } else missing.push({ code: 'COMPARE_NOT_CLEAN', detail: 'INCONCLUSIVE' });
    if (ctx.flags.testsGreenOld) record.testsGreenOld = true;
    if (ctx.flags.testsGreenNew) record.testsGreenNew = true;
    requireApproval(ctx, missing, 'domain-owner', 'compare', { kind: 'compare-sha256', sha256: cmp !== null && cmp.ok ? cmp.sha256 : null });
    requireApproval(ctx, missing, 'qa', 'test-green');
    requireApproval(ctx, missing, 'security', 'security-review');
  } else if (gate === 'G7') {
    if (!ctx.flags.rollbackRehearsed) missing.push({ code: 'ROLLBACK_NOT_REHEARSED', detail: 'pass --rollback-rehearsed after the rollback was rehearsed' });
    else record.rollbackRehearsed = true;
    requireApproval(ctx, missing, 'release-manager', 'rollback');
    requireApproval(ctx, missing, 'operations', 'rollout');
  } else if (gate === 'GC') {
    requireApproval(ctx, missing, 'service-owner', 'certification');
  }
  return { gate, missing, record };
}

/** Why `from -> to` is not a legal advance, or null when it is legal. */
export function illegalAdvance(from: FleetState, to: FleetState): string | null {
  if (to === 'certified') return from === 'rolled-out' ? 'use `fleet finish` to certify' : `${from} -> certified is not a transition`;
  if (to === 'blocked') return 'use `fleet block`';
  if (from === 'blocked') return 'the service is blocked: unblock it first';
  if (from === 'certified') return 'certified is terminal';
  if (from === 'not-started') return 'the service is not started: use `fleet start`';
  if (from === 'rolled-out') return 'use `fleet finish` to certify';
  const allowed = ADVANCE_TRANSITIONS[from] ?? [];
  return allowed.includes(to) ? null : `${from} -> ${to} is not a transition (allowed: ${allowed.join(', ')})`;
}
