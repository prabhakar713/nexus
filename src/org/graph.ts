import path from 'node:path';
import semver from 'semver';
import { writeOutputAtomic } from '../core/safe-write.js';
import { redactSecrets } from '../core/egress.js';
import { loadOrgStore } from './catalog.js';
import { readFacts, type OrgServiceFacts } from './types.js';

export interface OrgGraphEdge {
  consumer: string;
  publisher: string;
  packageName: string;
  kind: 'prod' | 'dev' | 'optional' | 'peer' | 'vendored';
  declared: string;
  locked: string | null;
  rangeAcceptsCurrent: boolean | null;
}

export interface UnresolvedEdge {
  consumer: string;
  package: string;
  declared: string;
  kind: string;
  reason: 'publisher-not-in-catalog' | 'vendored' | 'non-registry-git' | 'ORG_PUBLISHER_AMBIGUOUS';
}

export interface OrgGraph {
  schema: 1;
  kind: 'nexus-org-graph/1';
  services: string[];
  edges: OrgGraphEdge[];
  unresolved: UnresolvedEdge[];
  cycles: string[][];
}

export function loadAllFacts(orgDir: string): { facts: OrgServiceFacts[]; config: ReturnType<typeof loadOrgStore>['config'] } {
  const store = loadOrgStore(orgDir);
  const facts: OrgServiceFacts[] = [];
  for (const s of store.catalog.services) {
    const f = readFacts(store.orgDir, s.name);
    if (!f) throw new Error(`ORG_FACTS_MISSING: run nexus org scan first (missing ${s.name})`);
    facts.push(f);
  }
  facts.sort((a, b) => a.service.localeCompare(b.service));
  return { facts, config: store.config };
}

/** Tarjan strongly-connected components returning cycles of size >= 2 or self-loops. */
function findCycles(nodes: string[], adj: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const strongconnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1 || (scc.length === 1 && (adj.get(v) ?? []).includes(v))) {
        cycles.push(scc.sort());
      }
    }
  };

  for (const n of [...nodes].sort()) {
    if (!indices.has(n)) strongconnect(n);
  }
  return cycles;
}

export function buildOrgGraph(orgDir: string, opts: { includeDev?: boolean } = {}): OrgGraph {
  const { facts, config } = loadAllFacts(orgDir);
  const scopes = config.org.internalScopes;

  // Map packageName -> publishing services
  const publishersByPkg = new Map<string, OrgServiceFacts[]>();
  for (const f of facts) {
    if (!f.packageName) continue;
    const list = publishersByPkg.get(f.packageName) ?? [];
    list.push(f);
    publishersByPkg.set(f.packageName, list);
  }

  const edges: OrgGraphEdge[] = [];
  const unresolved: UnresolvedEdge[] = [];

  for (const f of facts) {
    for (const dep of f.dependencies) {
      if (dep.kind === 'dev' && !opts.includeDev) continue;

      if (dep.declared.startsWith('file:')) {
        unresolved.push({ consumer: f.service, package: dep.name, declared: dep.declared, kind: dep.kind, reason: 'vendored' });
        continue;
      }
      if (/^(?:git\+|git:\/\/|github:|https?:)/i.test(dep.declared)) {
        unresolved.push({ consumer: f.service, package: dep.name, declared: dep.declared, kind: dep.kind, reason: 'non-registry-git' });
        continue;
      }

      const pubs = publishersByPkg.get(dep.name) ?? [];
      if (pubs.length > 1) {
        unresolved.push({ consumer: f.service, package: dep.name, declared: dep.declared, kind: dep.kind, reason: 'ORG_PUBLISHER_AMBIGUOUS' });
        continue;
      }
      if (pubs.length === 1) {
        const pub = pubs[0]!;
        let rangeAcceptsCurrent: boolean | null = null;
        if (pub.packageVersion && semver.valid(pub.packageVersion)) {
          try {
            rangeAcceptsCurrent = semver.satisfies(pub.packageVersion, dep.declared);
          } catch {
            rangeAcceptsCurrent = null;
          }
        }
        edges.push({
          consumer: f.service,
          publisher: pub.service,
          packageName: dep.name,
          kind: dep.kind,
          declared: dep.declared,
          locked: dep.locked,
          rangeAcceptsCurrent,
        });
        continue;
      }

      const isInternal = scopes.some((s) => dep.name.startsWith(s));
      if (isInternal) {
        unresolved.push({ consumer: f.service, package: dep.name, declared: dep.declared, kind: dep.kind, reason: 'publisher-not-in-catalog' });
      }
    }
  }

  edges.sort((a, b) => a.consumer.localeCompare(b.consumer) || a.publisher.localeCompare(b.publisher) || a.packageName.localeCompare(b.packageName));
  unresolved.sort((a, b) => a.consumer.localeCompare(b.consumer) || a.package.localeCompare(b.package));

  const adj = new Map<string, string[]>();
  const serviceNames = facts.map((f) => f.service);
  for (const s of serviceNames) adj.set(s, []);
  for (const e of edges) {
    // dependency direction: consumer depends on publisher
    adj.get(e.consumer)?.push(e.publisher);
  }
  const cycles = findCycles(serviceNames, adj);

  const doc: OrgGraph = {
    schema: 1,
    kind: 'nexus-org-graph/1',
    services: serviceNames,
    edges,
    unresolved,
    cycles,
  };
  writeOutputAtomic(path.join(path.resolve(orgDir), 'graph.json'), redactSecrets(JSON.stringify(doc, null, 2)) + '\n');
  return doc;
}

export function orgOrder(orgDir: string): {
  waves: string[][];
  queue: string[];
  cycles: string[][];
} {
  const { facts } = loadAllFacts(orgDir);
  const graph = buildOrgGraph(orgDir);
  if (graph.cycles.length > 0) {
    throw new Error(`ORG_CYCLE: dependency cycle detected: ${graph.cycles.map((c) => c.join(' <-> ')).join('; ')}`);
  }

  const factBySvc = new Map(facts.map((f) => [f.service, f]));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>(); // publisher -> consumers waiting on it
  for (const s of graph.services) {
    inDegree.set(s, 0);
    dependents.set(s, []);
  }
  for (const e of graph.edges) {
    if (e.consumer === e.publisher) continue;
    inDegree.set(e.consumer, (inDegree.get(e.consumer) ?? 0) + 1);
    dependents.get(e.publisher)?.push(e.consumer);
  }

  const comparePriority = (a: string, b: string): number => {
    const fa = factBySvc.get(a)!;
    const fb = factBySvc.get(b)!;
    // Libraries first, then lowest risk (risk = 6 - tier => higher tier first), then alphabetical name
    const libDiff = (fa.serviceKind === 'library' ? 0 : 1) - (fb.serviceKind === 'library' ? 0 : 1);
    if (libDiff !== 0) return libDiff;
    const riskA = 6 - fa.tier;
    const riskB = 6 - fb.tier;
    if (riskA !== riskB) return riskA - riskB;
    return a.localeCompare(b);
  };

  // Wave grouping
  const waves: string[][] = [];
  const degWave = new Map(inDegree);
  let ready = graph.services.filter((s) => (degWave.get(s) ?? 0) === 0).sort(comparePriority);
  while (ready.length > 0) {
    waves.push(ready);
    const nextReady: string[] = [];
    for (const u of ready) {
      for (const v of dependents.get(u) ?? []) {
        const d = (degWave.get(v) ?? 0) - 1;
        degWave.set(v, d);
        if (d === 0) nextReady.push(v);
      }
    }
    ready = [...new Set(nextReady)].sort(comparePriority);
  }

  // 1-slot sequential queue using the same priority rule over all currently unlocked nodes
  const degQ = new Map(inDegree);
  const avail = graph.services.filter((s) => (degQ.get(s) ?? 0) === 0).sort(comparePriority);
  const queue: string[] = [];
  while (avail.length > 0) {
    avail.sort(comparePriority);
    const u = avail.shift()!;
    queue.push(u);
    for (const v of dependents.get(u) ?? []) {
      const d = (degQ.get(v) ?? 0) - 1;
      degQ.set(v, d);
      if (d === 0 && !avail.includes(v)) avail.push(v);
    }
  }

  return { waves, queue, cycles: graph.cycles };
}

export function orgBlast(orgDir: string, target: string): {
  target: string;
  resolvedService: string | null;
  directConsumers: string[];
  transitiveDependents: string[];
} {
  const { facts } = loadAllFacts(orgDir);
  const graph = buildOrgGraph(orgDir);
  const targetSvc =
    facts.find((f) => f.service === target)?.service
    ?? facts.find((f) => f.packageName === target)?.service
    ?? null;
  if (!targetSvc) {
    throw new Error(`ORG_UNKNOWN_SERVICE: ${target} is not a catalog service or published package`);
  }

  const direct = new Set<string>();
  const reverse = new Map<string, Set<string>>();
  for (const s of graph.services) reverse.set(s, new Set());
  for (const e of graph.edges) {
    reverse.get(e.publisher)?.add(e.consumer);
    if (e.publisher === targetSvc) direct.add(e.consumer);
  }

  const transitive = new Set<string>();
  const stack = [...direct];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (transitive.has(cur)) continue;
    transitive.add(cur);
    for (const next of reverse.get(cur) ?? []) {
      if (!transitive.has(next)) stack.push(next);
    }
  }

  return {
    target,
    resolvedService: targetSvc,
    directConsumers: [...direct].sort(),
    transitiveDependents: [...transitive].sort(),
  };
}
