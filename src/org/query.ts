import path from 'node:path';
import semver from 'semver';
import { writeOutputAtomic } from '../core/safe-write.js';
import { redactSecrets } from '../core/egress.js';
import { appendOrgChain, hashObject, readOrgIndex, verifyOrgChainFile, type OrgServiceFacts } from './types.js';
import { buildOrgGraph, loadAllFacts, orgOrder } from './graph.js';
import { checkOrgFloor } from './floor.js';

export interface OrgQueryOptions {
  what: 'services' | 'packages' | 'findings' | 'edges' | 'libraries' | 'unknowns';
  uses?: string;
  at?: 'declared' | 'locked' | 'either';
  rule?: string;
  node?: number;
  team?: string;
  tier?: number;
  failIfAny?: boolean;
}

export function queryOrg(orgDir: string, opts: OrgQueryOptions): {
  schema: 1;
  kind: 'nexus-org-query/1';
  what: string;
  complete: boolean;
  count: number;
  results: unknown[];
} {
  const { facts } = loadAllFacts(orgDir);
  const index = readOrgIndex(orgDir);
  const complete = facts.every((f) => f.lockfileVersion !== null && (!f.lockfilePartial || opts.at === 'declared'));

  let pkgNameFilter: string | null = null;
  let pkgRangeFilter: string | null = null;
  if (opts.uses) {
    const u = opts.uses.trim();
    if (u.startsWith('@')) {
      const slash = u.indexOf('/');
      const at = slash >= 0 ? u.indexOf('@', slash + 1) : -1;
      if (at >= 0) { pkgNameFilter = u.slice(0, at); pkgRangeFilter = u.slice(at + 1); }
      else pkgNameFilter = u;
    } else {
      const at = u.indexOf('@');
      if (at >= 0) { pkgNameFilter = u.slice(0, at); pkgRangeFilter = u.slice(at + 1); }
      else pkgNameFilter = u;
    }
  }

  const filterService = (f: OrgServiceFacts): boolean => {
    if (opts.team && f.team !== opts.team) return false;
    if (opts.tier !== undefined && f.tier !== opts.tier) return false;
    if (opts.node !== undefined && f.runMajor !== opts.node) return false;
    if (pkgNameFilter) {
      const match = f.dependencies.some((d) => {
        if (d.name !== pkgNameFilter) return false;
        if (!pkgRangeFilter) return true;
        const field = opts.at === 'declared' ? d.declared : opts.at === 'locked' ? d.locked : (d.locked ?? d.declared);
        if (!field) return false;
        try {
          return opts.at === 'declared' ? field === pkgRangeFilter : semver.satisfies(field, pkgRangeFilter);
        } catch {
          return false;
        }
      });
      if (!match) return false;
    }
    return true;
  };

  let results: unknown[] = [];
  if (opts.what === 'services') {
    results = facts.filter(filterService).map((f) => ({
      service: f.service,
      team: f.team,
      tier: f.tier,
      runMajor: f.runMajor,
      mustFix: f.mustFix,
      unproven: f.unproven,
    }));
  } else if (opts.what === 'findings') {
    const rows: unknown[] = [];
    for (const f of facts.filter(filterService)) {
      for (const hit of f.findings) {
        if (opts.rule && hit.ruleId !== opts.rule) continue;
        rows.push({ service: f.service, team: f.team, ...hit });
      }
    }
    results = rows;
  } else if (opts.what === 'edges') {
    const graph = buildOrgGraph(orgDir);
    results = graph.edges;
  } else if (opts.what === 'unknowns') {
    const graph = buildOrgGraph(orgDir);
    results = graph.unresolved;
  } else if (opts.what === 'libraries') {
    results = facts.filter((f) => f.serviceKind === 'library' && filterService(f)).map((f) => ({
      service: f.service,
      packageName: f.packageName,
      floorMajor: f.floorMajor,
      devMajor: f.devMajor,
    }));
  } else {
    results = index?.services ?? [];
  }

  return {
    schema: 1,
    kind: 'nexus-org-query/1',
    what: opts.what,
    complete,
    count: results.length,
    results,
  };
}

export function buildOrgPlan(orgDir: string, opts: { now?: string; outDir?: string } = {}): {
  schema: 1;
  kind: 'nexus-org-plan/1';
  now: string;
  queue: Array<{ position: number; service: string; phase: 'library' | 'service' | 'raise-floor'; team: string; tier: number; risk: number }>;
} {
  const { facts } = loadAllFacts(orgDir);
  const { queue: ordered } = orgOrder(orgDir);
  const graph = buildOrgGraph(orgDir);
  const factBySvc = new Map(facts.map((f) => [f.service, f]));
  const now = opts.now ?? new Date().toISOString();

  // Track last consumer position per library so we emit `<lib>.raise-floor` after its final consumer
  const lastConsumerPos = new Map<string, number>();
  ordered.forEach((svc, idx) => {
    for (const e of graph.edges) {
      if (e.consumer === svc) lastConsumerPos.set(e.publisher, idx);
    }
  });

  const items: Array<{ position: number; service: string; phase: 'library' | 'service' | 'raise-floor'; team: string; tier: number; risk: number }> = [];
  let pos = 1;
  ordered.forEach((svc, idx) => {
    const f = factBySvc.get(svc)!;
    items.push({
      position: pos++,
      service: svc,
      phase: f.serviceKind === 'library' ? 'library' : 'service',
      team: f.team,
      tier: f.tier,
      risk: 6 - f.tier,
    });
    for (const [libSvc, lastIdx] of [...lastConsumerPos.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (lastIdx === idx) {
        const lf = factBySvc.get(libSvc)!;
        items.push({
          position: pos++,
          service: libSvc,
          phase: 'raise-floor',
          team: lf.team,
          tier: lf.tier,
          risk: 6 - lf.tier,
        });
      }
    }
  });

  const doc = {
    schema: 1 as const,
    kind: 'nexus-org-plan/1' as const,
    now,
    queue: items,
  };
  if (opts.outDir) {
    const absOut = path.resolve(opts.outDir);
    writeOutputAtomic(path.join(absOut, 'plan.json'), redactSecrets(JSON.stringify(doc, null, 2)) + '\n');
  }
  appendOrgChain(orgDir, 'org.plan', null, {
    planSha256: hashObject(doc),
    graphSha256: hashObject(graph),
  }, now);
  return doc;
}

function purlFor(name: string, version: string): string {
  const encoded = name.startsWith('@') ? `%40${name.slice(1)}` : name;
  return `pkg:npm/${encoded}@${version}`;
}

export function buildOrgSbom(orgDir: string, outFile: string): Record<string, unknown> {
  const { facts, config } = loadAllFacts(orgDir);
  const graph = buildOrgGraph(orgDir);

  const components: Array<Record<string, unknown>> = [];
  const pkgPurls = new Map<string, { name: string; version: string; purl: string }>();
  const depsArray: Array<{ ref: string; dependsOn: string[] }> = [];

  for (const f of facts) {
    const svcRef = `svc:${f.service}`;
    components.push({
      'bom-ref': svcRef,
      type: f.serviceKind === 'library' ? 'library' : 'application',
      name: f.service,
      version: f.packageVersion ?? '0.0.0',
      properties: [
        { name: 'nexus:node-major', value: String(f.runMajor ?? 'unknown') },
        { name: 'nexus:tier', value: String(f.tier) },
        { name: 'nexus:partial', value: String(f.lockfilePartial) },
      ],
    });

    const dependsOn = new Set<string>();
    for (const d of f.dependencies) {
      if (!d.locked || !semver.valid(d.locked)) continue;
      const p = purlFor(d.name, d.locked);
      dependsOn.add(p);
      if (!pkgPurls.has(p)) pkgPurls.set(p, { name: d.name, version: d.locked, purl: p });
    }
    for (const e of graph.edges) {
      if (e.consumer === f.service) dependsOn.add(`svc:${e.publisher}`);
    }
    depsArray.push({ ref: svcRef, dependsOn: [...dependsOn].sort() });
  }

  for (const pkg of [...pkgPurls.values()].sort((a, b) => a.purl.localeCompare(b.purl))) {
    components.push({
      'bom-ref': pkg.purl,
      type: 'library',
      name: pkg.name,
      version: pkg.version,
      purl: pkg.purl,
    });
    depsArray.push({ ref: pkg.purl, dependsOn: [] });
  }

  const doc = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    metadata: {
      component: {
        'bom-ref': `org:${config.org.name}`,
        type: 'application',
        name: `${config.org.name}-fleet`,
      },
    },
    components,
    dependencies: depsArray,
  };

  writeOutputAtomic(path.resolve(outFile), redactSecrets(JSON.stringify(doc, null, 2)) + '\n');
  appendOrgChain(orgDir, 'org.export', null, { kind: 'sbom', sha256: hashObject(doc) });
  return doc;
}

export { checkOrgFloor, verifyOrgChainFile };
