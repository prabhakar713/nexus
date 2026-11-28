import { describe, expect, it } from 'vitest';
import { verifyChain } from '../src/core/hashchain.js';
import { computeNext } from '../src/fleet/next.js';
import { parseFleetJson } from '../src/fleet/registry.js';
import { replay } from '../src/fleet/replay.js';
import { round4, serviceTokens, weightedJaccard, WEIGHTS } from '../src/fleet/similarity.js';
import { ledgerPrefix, readFixture } from './phase3-helpers.js';

function load(n: number, edit?: (j: Record<string, any>) => void) {
  const j = JSON.parse(readFixture('fleet', 'fleet.json')) as Record<string, any>;
  edit?.(j);
  const parsed = parseFleetJson(JSON.stringify(j));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const entries = verifyChain(ledgerPrefix(n)).parsed;
  return { registry: parsed.fleet, replay: replay(entries, { registry: parsed.fleet }) };
}

describe('weighted Jaccard (SPEC 4.6)', () => {
  it('the weights are node 3, framework 2, package manager 1, tag 1, key dependency 1', () => {
    expect(WEIGHTS).toEqual({ node: 3, fw: 2, pm: 1, tag: 1, dep: 1 });
  });

  it('the worked numbers at L16 (reference shared-lib-core)', () => {
    const { registry } = load(16);
    const by = Object.fromEntries(registry.services.map((s) => [s.name, s]));
    const ref = serviceTokens(by['shared-lib-core']!);
    const sim = (n: string): number => round4(weightedJaccard(serviceTokens(by[n]!), ref).value);
    expect(sim('cards-api')).toBe(0.4444);
    expect(sim('accounts-api')).toBe(0.1667);
    expect(sim('statements-batch')).toBe(0.0909);
    expect(sim('payments-api')).toBe(0.0833);
    expect(sim('notifications-worker')).toBe(0.0833);
  });

  it('two empty token sets give 0, identical sets give 1', () => {
    expect(weightedJaccard(new Map(), new Map()).value).toBe(0);
    const t = serviceTokens(load(1).registry.services[0]!);
    expect(weightedJaccard(t, t).value).toBe(1);
  });
});

describe('next ranking rules', () => {
  it('rule 1: more uncertified dependents first (shared-lib-core has two)', () => {
    const r = computeNext(...Object.values(load(1)) as [any, any]);
    expect(r.proposal).toBe('shared-lib-core');
    expect(r.explanation.some((l) => l.startsWith('RULE_1'))).toBe(true);
  });

  it('rule 4: equal dependents, similarity and risk are ordered by name', () => {
    const { registry, replay: rep } = load(1, (j) => {
      for (const s of j.services) { s.risk = 2; s.frameworks = []; s.tags = []; s.keyDeps = []; s.from = 16; s.dependsOn = []; }
    });
    const r = computeNext(registry, rep);
    const names = r.ranking.map((x) => x.service);
    expect(names).toEqual([...names].sort());
  });

  it('with every service certified or started there is no candidate and no proposal', () => {
    const { registry, replay: rep } = load(19, (j) => { j.services = j.services.filter((s: any) => ['cards-api', 'shared-lib-core'].includes(s.name)); });
    const r = computeNext(registry, rep);
    expect(r.proposal).toBeNull();
    expect(r.blockedBy).toEqual({ service: 'cards-api', state: 'baseline-ready' });
  });

  it('with several certified services the similarity is the maximum over them (assumption A-12)', () => {
    const { registry, replay: rep } = load(16);
    const certifiedTwice = { ...rep, states: { ...rep.states, 'notifications-worker': 'certified' as const } };
    const r = computeNext(registry, certifiedTwice as typeof rep);
    const cards = r.ranking.find((x) => x.service === 'cards-api')!;
    expect(cards.similarity).toBeGreaterThanOrEqual(0.4444);
  });
});
