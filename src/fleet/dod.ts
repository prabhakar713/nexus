import { approvalStatus, type GateEvidence, type Missing } from './gates.js';
import type { AdvanceRecord, ServiceReplay } from './replay.js';

/**
 * Definition of done derivation (T44, SPEC 4.7). Every item is DERIVED from the replayed ledger and (for DOD-07, DOD-08) from the evidence folder;
 * nothing is typed in by the operator except `--na` for DOD-09 and DOD-10 with a reason code.
 */

export const DOD_IDS = ['DOD-01', 'DOD-02', 'DOD-03', 'DOD-04', 'DOD-05', 'DOD-06', 'DOD-07', 'DOD-08', 'DOD-09', 'DOD-10'] as const;
export type DodId = (typeof DOD_IDS)[number];
/** Only these two may be recorded as not applicable. */
export const NA_ALLOWED: readonly DodId[] = ['DOD-09', 'DOD-10'];

export interface DodItem {
  id: DodId;
  title: string;
  met: boolean;
  /** True when the operator declared it not applicable (DOD-09, DOD-10). A `na` item counts as satisfied. */
  na: boolean;
  /** Reason code of the first thing missing (null when met). */
  code: string | null;
  detail: string | null;
}

const TITLES: Record<DodId, string> = {
  'DOD-01': 'Baseline READY before changes',
  'DOD-02': 'Tests green on the old Node',
  'DOD-03': 'Tests green on Node 24',
  'DOD-04': 'Behaviour compared',
  'DOD-05': 'All gate approvals present and valid',
  'DOD-06': 'Rollback rehearsed',
  'DOD-07': 'Evidence complete',
  'DOD-08': 'Outcomes recorded',
  'DOD-09': 'Dependency and lockfile changes approved',
  'DOD-10': 'Certificates and keys reviewed',
};

function lastAdvance(svc: ServiceReplay, to: string): AdvanceRecord | undefined {
  let out: AdvanceRecord | undefined;
  for (const a of svc.advances) if (a.toState === to) out = a;
  return out;
}

const REQUIRED_FOR_DOD05: ReadonlyArray<{ role: string; scope: string; afterChanges: boolean }> = [
  { role: 'domain-owner', scope: 'scenarios', afterChanges: false },
  { role: 'service-owner', scope: 'plan', afterChanges: false },
  { role: 'domain-owner', scope: 'compare', afterChanges: true },
  { role: 'qa', scope: 'test-green', afterChanges: true },
  { role: 'security', scope: 'security-review', afterChanges: true },
  { role: 'release-manager', scope: 'rollback', afterChanges: true },
  { role: 'operations', scope: 'rollout', afterChanges: true },
];

/** Derives the ten items at the end of `svc`'s history. `na` holds the ids the operator declared not applicable (already validated by the caller). */
export function deriveDod(svc: ServiceReplay, ev: GateEvidence, na: ReadonlySet<string>): DodItem[] {
  const items: DodItem[] = [];
  const add = (id: DodId, problems: Missing[]): void => {
    const first = problems[0];
    const declaredNa = NA_ALLOWED.includes(id) && na.has(id);
    items.push({ id, title: TITLES[id], met: problems.length === 0, na: declaredNa, code: first?.code ?? null, detail: first?.detail ?? null });
  };
  const g1 = svc.advances.find((a) => a.toState === 'baseline-ready');
  add('DOD-01', g1 && g1.baselineVerdict === 'READY' ? [] : [{ code: 'BASELINE_NOT_READY', detail: 'no advance to baseline-ready with baselineVerdict READY in the ledger' }]);
  const g6 = lastAdvance(svc, 'approved');
  add('DOD-02', g6 && g6.testsGreenOld === true ? [] : [{ code: 'TESTS_NOT_GREEN', detail: 'the G6 advance does not record testsGreenOld' }]);
  add('DOD-03', g6 && g6.testsGreenNew === true ? [] : [{ code: 'TESTS_NOT_GREEN', detail: 'the G6 advance does not record testsGreenNew' }]);
  const cmpApproval = approvalStatus(svc, 'domain-owner', 'compare', true);
  {
    const p: Missing[] = [];
    if (!g6 || (g6.compareVerdict !== 'CLEAN' && g6.compareVerdict !== 'ACCEPTED')) p.push({ code: 'COMPARE_NOT_CLEAN', detail: 'the G6 advance does not record compareVerdict CLEAN or ACCEPTED' });
    if (cmpApproval.status !== 'valid') p.push({ code: cmpApproval.status === 'void' ? 'APPROVAL_VOID' : cmpApproval.status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_MISSING', detail: 'domain-owner/compare' });
    add('DOD-04', p);
  }
  {
    const p: Missing[] = [];
    for (const r of REQUIRED_FOR_DOD05) {
      const st = approvalStatus(svc, r.role, r.scope, r.afterChanges);
      if (st.status !== 'valid') p.push({ code: st.status === 'void' ? 'APPROVAL_VOID' : st.status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_MISSING', detail: `${r.role}/${r.scope}` });
    }
    add('DOD-05', p);
  }
  {
    const g7 = lastAdvance(svc, 'rolled-out');
    const p: Missing[] = [];
    if (!g7 || g7.rollbackRehearsed !== true) p.push({ code: 'ROLLBACK_NOT_REHEARSED', detail: 'the G7 advance does not record rollbackRehearsed' });
    const rb = approvalStatus(svc, 'release-manager', 'rollback', true);
    if (rb.status !== 'valid') p.push({ code: rb.status === 'void' ? 'APPROVAL_VOID' : rb.status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_MISSING', detail: 'release-manager/rollback' });
    add('DOD-06', p);
  }
  {
    const p: Missing[] = [];
    if (!ev.evidenceGiven) p.push({ code: 'EVIDENCE_REQUIRED', detail: '--evidence' });
    else {
      const b = ev.baseline;
      if (b === null || !b.available) p.push({ code: 'BASELINE_CHECK_UNAVAILABLE', detail: b !== null && !b.available ? b.reason : 'baseline check unavailable' });
      else if (b.verdict !== 'READY' || !b.complete) p.push({ code: 'BASELINE_NOT_READY', detail: b.verdict });
      if (ev.runs === null || !ev.runs.ok) p.push({ code: 'RUNS_MISSING', detail: ev.runs === null ? 'runs not read' : ev.runs.missing.join(', ') });
    }
    add('DOD-07', p);
  }
  {
    const p: Missing[] = [];
    const o = ev.outcomes;
    if (!ev.evidenceGiven) p.push({ code: 'EVIDENCE_REQUIRED', detail: '--evidence' });
    else if (o === null || !o.ok) p.push({ code: o !== null && !o.ok && o.reason === 'INVALID' ? 'OUTCOMES_INVALID' : 'OUTCOMES_MISSING', detail: 'outcomes.json' });
    else if (!o.allApproved) p.push({ code: 'OUTCOME_NOT_APPROVED', detail: 'an outcome has no approvedBy' });
    add('DOD-08', p);
  }
  const dep = approvalStatus(svc, 'security', 'dependencies', false);
  add('DOD-09', dep.status === 'valid' ? [] : [{ code: dep.status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_MISSING', detail: 'security/dependencies' }]);
  const certs = approvalStatus(svc, 'security', 'certs', false);
  add('DOD-10', certs.status === 'valid' ? [] : [{ code: certs.status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_MISSING', detail: 'security/certs' }]);
  return items;
}

/** Items that block certification: not met and not declared not applicable. */
export function unmetDod(items: readonly DodItem[]): DodItem[] {
  return items.filter((i) => !i.met && !i.na);
}

/** The `dod` object of the service.finish entry: DOD-01..10 -> "met" or "na". */
export function dodRecord(items: readonly DodItem[]): Record<string, 'met' | 'na'> {
  const out: Record<string, 'met' | 'na'> = {};
  for (const i of items) out[i.id] = i.na ? 'na' : 'met';
  return out;
}
