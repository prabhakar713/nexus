import path from 'node:path';
import { findForbiddenContent } from '../core/hashchain.js';
import { isInside } from '../core/inside.js';
import { loadChain, LEDGER_FILE } from './ledger.js';
import { readRegistry, replayOrRefuse, type FleetView } from './context.js';
import { evaluateGate, NO_EVIDENCE, NO_FLAGS, type Missing } from './gates.js';
import { readScenariosHash } from './evidence.js';
import type { FsPort } from './ports.js';
import { Refusal } from './refusal.js';
import { effectiveCap, serviceDir, type FleetRegistry, type FleetService } from './registry.js';
import { ADVANCE_TRANSITIONS, isCertified, STATES, type FleetState, type ReplayResult, type ServiceReplay } from './replay.js';

/**
 * Read-only views of the fleet (T44, SPEC 4.8): `status`, `history`, `verify`. They never write. `status` and `history` derive state only from a verified chain
 * (the caller loaded a FleetView); `verify` inspects the chain itself and reports instead of refusing.
 */

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface NextGate { to: FleetState; gate: string; met: boolean; missing: Missing[] }

/** The next gate of a service, evaluated WITHOUT evidence or flags (so evidence-dependent requirements show as missing: the honest "what is still to do"). */
export function nextGateOf(view: Pick<FleetView, 'registry' | 'replay'>, service: FleetService): NextGate | null {
  const svc = view.replay.services[service.name];
  const state = view.replay.states[service.name] ?? 'not-started';
  if (state === 'certified' || state === 'blocked') return null;
  if (state === 'not-started') {
    const missing: Missing[] = [];
    const pending = view.registry.policy.requireDependenciesCertified ? service.dependsOn.filter((d) => !isCertified(view.replay, d)).sort(cmp) : [];
    if (pending.length > 0) missing.push({ code: 'DEPENDENCY_NOT_CERTIFIED', detail: pending.join(', ') });
    if (view.replay.inProgress.length >= effectiveCap(view.registry.policy)) missing.push({ code: 'MAX_IN_PROGRESS', detail: view.replay.inProgress.join(', ') });
    return { to: 'discovery', gate: 'G0', met: missing.length === 0, missing };
  }
  if (svc === undefined) return null;
  if (state === 'rolled-out') {
    const g = evaluateGate('rolled-out', 'certified', { service, svc, flags: NO_FLAGS, ev: NO_EVIDENCE });
    return { to: 'certified', gate: 'GC', met: g.missing.length === 0, missing: [...g.missing, { code: 'EVIDENCE_REQUIRED', detail: 'finish needs --evidence for DOD-07 and DOD-08' }] };
  }
  const to = (ADVANCE_TRANSITIONS[state] ?? [])[0];
  if (to === undefined) return null;
  const g = evaluateGate(state, to, { service, svc, flags: NO_FLAGS, ev: NO_EVIDENCE });
  return { to, gate: g.gate, met: g.missing.length === 0, missing: g.missing };
}

export interface ServiceStatus {
  name: string;
  state: FleetState;
  since: string | null;
  ticket: string | null;
  dependsOn: string[];
  dependenciesCertified: boolean;
  nextGate: NextGate | null;
}

function serviceStatus(view: FleetView, s: FleetService): ServiceStatus {
  const rep: ServiceReplay | undefined = view.replay.services[s.name];
  return {
    name: s.name,
    state: view.replay.states[s.name] ?? 'not-started',
    since: rep?.since ?? null,
    ticket: rep?.ticket ?? null,
    dependsOn: [...s.dependsOn].sort(cmp),
    dependenciesCertified: s.dependsOn.every((d) => isCertified(view.replay, d)),
    nextGate: nextGateOf(view, s),
  };
}

export function chainSummary(view: FleetView): { ok: true; entries: number; head: string | null } {
  return { ok: true, entries: view.verify.entries, head: view.verify.head };
}

export function countsOf(replay: ReplayResult, registry: FleetRegistry): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const st of STATES) counts[st] = 0;
  for (const s of registry.services) counts[replay.states[s.name] ?? 'not-started']!++;
  return counts;
}

/** The `nexus-fleet-status` document. */
export function buildStatus(view: FleetView): Record<string, unknown> {
  const services = view.registry.services.map((s) => serviceStatus(view, s));
  return {
    schema: 1,
    kind: 'nexus-fleet-status',
    chain: chainSummary(view),
    inProgress: view.replay.inProgress,
    services,
    counts: countsOf(view.replay, view.registry),
  };
}

export interface HistoryItem {
  seq: number;
  ts: string;
  actor: string;
  event: string;
  /** State of the service after this entry. */
  state: FleetState;
  [key: string]: unknown;
}

const HISTORY_KEYS = ['gate', 'fromState', 'toState', 'role', 'scope', 'decision', 'reasonCode', 'ticket', 'approver', 'approvalRef', 'followedProposal', 'baselineVerdict', 'compareVerdict', 'testsGreenOld', 'testsGreenNew', 'rollbackRehearsed', 'parallel'];

/** Entries of one service: seq, ts, actor, event, state after the entry, and only codes, ids and booleans of `data` (never other values). */
export function buildHistory(view: FleetView, name: string): HistoryItem[] {
  const out: HistoryItem[] = [];
  let state: FleetState = 'not-started';
  let blockedFrom: FleetState | null = null;
  for (const e of view.entries) {
    if (e.service !== name) continue;
    const d = e.data;
    if (e.event === 'service.start') state = 'discovery';
    else if (e.event === 'service.advance' && typeof d.toState === 'string') state = d.toState as FleetState;
    else if (e.event === 'service.finish') state = 'certified';
    else if (e.event === 'service.block') { blockedFrom = state; state = 'blocked'; }
    else if (e.event === 'service.unblock' && blockedFrom !== null) { state = blockedFrom; blockedFrom = null; }
    const item: HistoryItem = { seq: e.seq, ts: e.ts, actor: e.actor, event: e.event, state };
    for (const k of HISTORY_KEYS) if (k in d && (typeof d[k] === 'string' || typeof d[k] === 'boolean')) item[k] = d[k];
    out.push(item);
  }
  return out;
}

/** The `nexus-fleet-status` document for one service. */
export function buildServiceStatus(view: FleetView, name: string): Record<string, unknown> | null {
  const s = view.registry.services.find((x) => x.name === name);
  if (s === undefined) return null;
  return {
    schema: 1,
    kind: 'nexus-fleet-status',
    chain: chainSummary(view),
    inProgress: view.replay.inProgress,
    service: serviceStatus(view, s),
    history: buildHistory(view, name),
  };
}

/** Human text of the status (the format of fixtures/phase3/fleet/EXPECTED.md). */
export function statusText(view: FleetView): string {
  const byState = (st: FleetState): string[] => view.registry.services.filter((s) => (view.replay.states[s.name] ?? 'not-started') === st).map((s) => s.name);
  const lines = [`services: ${view.registry.services.length}`];
  lines.push(`certified: ${byState('certified').join(', ') || 'none'}`);
  const inProg = view.replay.inProgress.map((n) => `${n} (${view.replay.states[n]})`);
  lines.push(`in progress: ${inProg.join(', ') || 'none'}`);
  lines.push(`not-started: ${byState('not-started').join(', ') || 'none'}`);
  lines.push(`blocked: ${byState('blocked').join(', ') || 'none'}`);
  const head = view.verify.head;
  lines.push(`chain: ok, ${view.verify.entries} entries, head ${head === null ? 'none' : head.slice(0, 8) + '...' + head.slice(-5)}`);
  return lines.join('\n') + '\n';
}

/* --------------------------------------- verify --------------------------------------- */

export interface VerifyProblem { code: string; seq: number | null; detail: string }
export interface VerifyWarning { code: string; seq: number | null; detail: string }

export interface FleetVerifyDoc {
  schema: 1;
  kind: 'nexus-fleet-verify';
  ok: boolean;
  entries: number;
  head: string | null;
  problems: VerifyProblem[];
  warnings: VerifyWarning[];
}

/**
 * `fleet verify`: the chain (with the optional anchor), the fleet.json hash against fleet.init (FLEET_JSON_CHANGED is a WARNING: adding a service is legitimate),
 * every ledger service present in fleet.json (SERVICE_REMOVED is an error), a successful replay (STATE_REPLAY_FAILED) and, with an evidence root, hash-bound
 * scenarios approvals that no longer match the evidence (APPROVAL_STALE, a warning). Returns the document and the exit code (0 ok, 1 problems, 2 unreadable).
 * Throws Refusal for an unreadable folder (FLEET_INVALID, LEDGER_EMPTY, EVIDENCE_INSIDE_PROJECT).
 */
export function verifyFleet(fleetDir: string, fs: FsPort, opts: { anchor?: string; evidenceRoot?: string } = {}): { doc: FleetVerifyDoc; exitCode: 0 | 1 | 2 } {
  const { registry, fleetJsonSha256, dir } = readRegistry(fleetDir, fs);
  if (opts.evidenceRoot !== undefined) {
    for (const s of registry.services) if (isInside(serviceDir(dir, s), opts.evidenceRoot)) throw new Refusal('EVIDENCE_INSIDE_PROJECT', `--evidence-root is inside the directory of service ${s.name}`);
  }
  const file = path.join(dir, LEDGER_FILE);
  const loaded = loadChain(file, fs, opts.anchor !== undefined ? { anchor: opts.anchor } : {});
  const v = loaded.verify;
  const problems: VerifyProblem[] = v.problems.map((p) => ({ code: p.code, seq: p.seq, detail: p.detail }));
  const warnings: VerifyWarning[] = [];
  for (const w of v.warnings) warnings.push({ code: w.code, seq: w.seq, detail: w.code === 'CLOCK_BEHIND' ? 'ts is earlier than the previous entry' : 'the line is not in canonical form' });
  for (const e of v.parsed) {
    const bad = findForbiddenContent(e.data);
    if (bad) warnings.push({ code: 'LEDGER_FORBIDDEN_CONTENT', seq: e.seq, detail: `${bad.reason} at ${bad.field}` });
  }
  let replay: ReplayResult | null = null;
  if (v.ok) {
    try {
      replay = replayOrRefuse(v.parsed, registry);
    } catch (e) {
      if (e instanceof Refusal) problems.push({ code: 'STATE_REPLAY_FAILED', seq: typeof e.extra.seq === 'number' ? e.extra.seq : null, detail: e.message });
      else throw e;
    }
  }
  const known = new Set(registry.services.map((s) => s.name));
  const removed = new Map<string, number>();
  for (const e of v.parsed) if (typeof e.service === 'string' && !known.has(e.service) && !removed.has(e.service)) removed.set(e.service, e.seq);
  for (const [name, seq] of [...removed].sort(([a], [b]) => cmp(a, b))) problems.push({ code: 'SERVICE_REMOVED', seq, detail: `service ${name} has ledger entries but is not in fleet.json` });
  const init = v.parsed[0];
  if (init !== undefined && init.event === 'fleet.init' && typeof init.data.fleetJsonSha256 === 'string' && init.data.fleetJsonSha256 !== fleetJsonSha256) {
    warnings.push({ code: 'FLEET_JSON_CHANGED', seq: init.seq, detail: 'fleet.json differs from the version recorded by fleet.init (a registry edit, for example a new service)' });
  }
  // SEC-013: a structurally valid chain is not an approval. The default is fail closed. A broken chain keeps its own code.
  if (opts.anchor === undefined && v.problems.length === 0 && v.entries > 0) {
    problems.push({
      code: 'ANCHOR_REQUIRED',
      seq: null,
      detail: 'an approval chain is not accepted without an external anchor (a hash stored outside this file). A truncated or rebuilt chain looks intact until that anchor is supplied. Passing this file\'s own head is not an external anchor.',
    });
  }
  if (opts.evidenceRoot !== undefined && replay !== null) {
    for (const [name, svc] of Object.entries(replay.services)) {
      const latest = [...svc.approvals].reverse().find((a) => a.role === 'domain-owner' && a.scope === 'scenarios' && a.decision === 'approved');
      if (!latest || latest.bindsTo?.kind !== 'scenarios-sha256') continue;
      const h = readScenariosHash(path.join(path.resolve(opts.evidenceRoot), name), fs);
      if (!h.ok) warnings.push({ code: 'EVIDENCE_REQUIRED', seq: latest.seq, detail: `no readable baseline/scenarios.json under the evidence root for ${name}` });
      else if (h.sha256 !== latest.bindsTo.sha256) warnings.push({ code: 'APPROVAL_STALE', seq: latest.seq, detail: `the scenarios of ${name} changed after the approval` });
    }
  }
  const ok = problems.length === 0;
  const unreadable = problems.some((p) => p.code === 'LEDGER_FORMAT' || p.code === 'LEDGER_EMPTY');
  return {
    doc: { schema: 1, kind: 'nexus-fleet-verify', ok, entries: v.entries, head: v.head, problems, warnings },
    exitCode: ok ? 0 : unreadable ? 2 : 1,
  };
}
