import { effectiveCap, type FleetRegistry, type FleetService } from './registry.js';
import { isCertified, type FleetState, type ReplayResult } from './replay.js';
import { round4, serviceTokens, weightedJaccard } from './similarity.js';

/**
 * `fleet next` (T44, SPEC 4.6): which service to start next, by explicit rules, with an explanation made of fixed-format lines (no free text from files).
 * Candidates: services in `not-started` whose dependencies are all certified (when the policy requires it). Order, falling through on ties:
 *   1. shared libraries first: number of UNCERTIFIED TRANSITIVE dependents, descending;
 *   2. similarity to certified services (maximum weighted Jaccard, A-12), descending, compared unrounded;
 *   3. risk ascending (1 before 5);
 *   4. name by UTF-16 code unit.
 * When the cap of services in progress is reached the proposal is null, `blockedBy` names the service and state, and the ranking is informational.
 */

export interface RankedService {
  rank: number;
  service: string;
  /** Number of uncertified transitive dependents. */
  dependents: number;
  dependentNames: string[];
  /** Rounded to 4 decimals for output; the order uses the unrounded value. */
  similarity: number;
  risk: number;
  from: number;
}

export interface IneligibleService { service: string; code: 'DEPENDENCY_NOT_CERTIFIED' | 'ALREADY_STARTED' | 'ALREADY_CERTIFIED' | 'BLOCKED'; detail: string[] }

export interface NextResult {
  proposal: string | null;
  blockedBy: { service: string; state: FleetState } | null;
  ranking: RankedService[];
  ineligible: IneligibleService[];
  explanation: string[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Names of the services that depend on `name` directly or indirectly and are not certified. */
export function uncertifiedDependents(registry: FleetRegistry, replay: ReplayResult, name: string): string[] {
  const reverse = new Map<string, string[]>();
  for (const s of registry.services) for (const d of s.dependsOn) { const l = reverse.get(d); if (l) l.push(s.name); else reverse.set(d, [s.name]); }
  const seen = new Set<string>();
  const queue = [name];
  while (queue.length > 0) {
    const n = queue.pop()!;
    for (const dep of reverse.get(n) ?? []) if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
  }
  return [...seen].filter((s) => !isCertified(replay, s)).sort(cmp);
}

/** Maximum similarity of a service to any certified service (0 when none is certified). */
export function similarityToCertified(registry: FleetRegistry, replay: ReplayResult, s: FleetService): number {
  const mine = serviceTokens(s);
  let best = 0;
  for (const other of registry.services) {
    if (other.name === s.name || !isCertified(replay, other.name)) continue;
    const v = weightedJaccard(mine, serviceTokens(other)).value;
    if (v > best) best = v;
  }
  return best;
}

export function computeNext(registry: FleetRegistry, replay: ReplayResult): NextResult {
  const stateOf = (n: string): FleetState => replay.states[n] ?? 'not-started';
  const ineligible: IneligibleService[] = [];
  const candidates: Array<{ s: FleetService; dependents: string[]; sim: number }> = [];
  for (const s of registry.services) {
    const st = stateOf(s.name);
    if (st === 'certified') ineligible.push({ service: s.name, code: 'ALREADY_CERTIFIED', detail: [] });
    else if (st === 'blocked') ineligible.push({ service: s.name, code: 'BLOCKED', detail: [] });
    else if (st !== 'not-started') ineligible.push({ service: s.name, code: 'ALREADY_STARTED', detail: [st] });
    else {
      const pending = registry.policy.requireDependenciesCertified ? s.dependsOn.filter((d) => !isCertified(replay, d)).sort(cmp) : [];
      if (pending.length > 0) ineligible.push({ service: s.name, code: 'DEPENDENCY_NOT_CERTIFIED', detail: pending });
      else candidates.push({ s, dependents: uncertifiedDependents(registry, replay, s.name), sim: similarityToCertified(registry, replay, s) });
    }
  }
  ineligible.sort((a, b) => cmp(a.service, b.service));
  candidates.sort((a, b) =>
    (b.dependents.length - a.dependents.length) || (b.sim - a.sim) || (a.s.risk - b.s.risk) || cmp(a.s.name, b.s.name));
  const ranking: RankedService[] = candidates.map((c, i) => ({
    rank: i + 1, service: c.s.name, dependents: c.dependents.length, dependentNames: c.dependents, similarity: round4(c.sim), risk: c.s.risk, from: c.s.from,
  }));

  const cap = effectiveCap(registry.policy);
  const busy = replay.inProgress;
  const blocked = busy.length >= cap && busy.length > 0;
  const firstBusy = busy[0];
  const blockedBy = blocked && firstBusy !== undefined ? { service: firstBusy, state: stateOf(firstBusy) } : null;

  const explanation: string[] = [];
  const top = candidates[0];
  const second = candidates[1];
  if (top === undefined) explanation.push('NO_CANDIDATE');
  else if (second === undefined) explanation.push(`ONLY_CANDIDATE ${top.s.name}`);
  else {
    let separated = false;
    if (top.dependents.length > second.dependents.length) {
      separated = true;
      explanation.push(`RULE_1 ${top.s.name} has ${top.dependents.length} uncertified dependents (${top.dependents.join(', ') || 'none'}); ${second.s.name} has ${second.dependents.length}`);
    }
    if (top.sim > second.sim) {
      separated = true;
      explanation.push(`RULE_2 ${top.s.name} similarity ${round4(top.sim).toFixed(4)} to certified services; ${second.s.name} ${round4(second.sim).toFixed(4)}`);
    }
    if (top.s.risk < second.s.risk) {
      separated = true;
      explanation.push(`RULE_3 ${top.s.name} risk ${top.s.risk}; ${second.s.name} risk ${second.s.risk}`);
    }
    if (!separated) explanation.push(`RULE_4 ${top.s.name} sorts before ${second.s.name} by name`);
  }
  if (blockedBy !== null) explanation.push(`IN_PROGRESS ${blockedBy.service} ${blockedBy.state}`);
  for (const i of ineligible) explanation.push(`INELIGIBLE ${i.service} ${i.code}${i.detail.length > 0 ? ' ' + i.detail.join(', ') : ''}`);

  return { proposal: blockedBy === null && top !== undefined ? top.s.name : null, blockedBy, ranking, ineligible, explanation };
}

