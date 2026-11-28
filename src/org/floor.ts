import semver from 'semver';
import { resolveDeclared } from '../core/node-version.js';
import { buildOrgGraph, loadAllFacts } from './graph.js';

export interface FloorFinding {
  id: string;
  severity: 'must-fix' | 'requires-testing' | 'verify';
  confidence: 'SAFE' | 'REVIEW' | 'UNPROVEN';
  file: string | null;
  line: number | null;
  api: string | null;
  addedIn: string | null;
  enginesClaimsSupport: boolean;
  detail: string;
}

export interface FloorReport {
  schema: 1;
  kind: 'nexus-org-floor/1';
  library: string;
  proposedEngines: string | null;
  oldestConsumer: { service: string; major: number } | null;
  receiving: Array<{ service: string; runMajor: number | null; moduleType: string | null; lockfilePartial: boolean }>;
  unknownConsumers: string[];
  findings: FloorFinding[];
  verdict: 'OK' | 'REFUSE-AS-PATCH-OR-RELEASE-MAJOR' | 'INCONCLUSIVE';
  ways: string[];
}

export function checkOrgFloor(
  orgDir: string,
  libraryTarget: string,
  opts: { proposedEngines?: string } = {},
): FloorReport {
  const { facts } = loadAllFacts(orgDir);
  const graph = buildOrgGraph(orgDir);

  const lib =
    facts.find((f) => f.service === libraryTarget)
    ?? facts.find((f) => f.packageName === libraryTarget);
  if (!lib) {
    throw new Error(`ORG_UNKNOWN_SERVICE: library not found in catalog: ${libraryTarget}`);
  }

  const factBySvc = new Map(facts.map((f) => [f.service, f]));
  const incomingEdges = graph.edges.filter((e) => e.publisher === lib.service);

  const receiving = incomingEdges
    .filter((e) => e.rangeAcceptsCurrent !== false)
    .map((e) => {
      const c = factBySvc.get(e.consumer)!;
      return {
        service: c.service,
        runMajor: c.runMajor,
        moduleType: c.moduleType,
        lockfilePartial: c.lockfilePartial,
      };
    })
    .sort((a, b) => a.service.localeCompare(b.service));

  const unknownConsumers = receiving.filter((r) => r.runMajor === null).map((r) => r.service);
  const knownConsumers = receiving
    .filter((r): r is { service: string; runMajor: number; moduleType: 'module' | 'commonjs' | null; lockfilePartial: boolean } => r.runMajor !== null)
    .sort((a, b) => a.runMajor - b.runMajor || a.service.localeCompare(b.service));

  const oldestConsumer = knownConsumers.length > 0
    ? { service: knownConsumers[0]!.service, major: knownConsumers[0]!.runMajor }
    : null;

  const effectiveEngines = opts.proposedEngines ?? lib.enginesNode;
  const enginesFloor = effectiveEngines ? resolveDeclared(effectiveEngines).major : null;
  const findings: FloorFinding[] = [];

  // D1: FLOOR-ENGINES (declared/proposed engines lower bound exceeds oldest catalog consumer)
  if (effectiveEngines && oldestConsumer && enginesFloor !== null && enginesFloor > oldestConsumer.major) {
    findings.push({
      id: 'FLOOR-ENGINES',
      severity: 'must-fix',
      confidence: 'SAFE',
      file: 'package.json',
      line: 1,
      api: null,
      addedIn: null,
      enginesClaimsSupport: false,
      detail: `engines.node (${effectiveEngines}) starts at Node ${enginesFloor}, above oldest receiving consumer ${oldestConsumer.service} (Node ${oldestConsumer.major}).`,
    });
  }

  // D2: FLOOR-ESM (ESM publisher against CJS consumer below Node 22 / 20.19)
  if (lib.moduleType === 'module') {
    for (const r of knownConsumers) {
      if (r.moduleType === 'commonjs' && r.runMajor < 20) {
        findings.push({
          id: 'FLOOR-ESM',
          severity: 'must-fix',
          confidence: 'SAFE',
          file: 'package.json',
          line: 1,
          api: 'ESM module',
          addedIn: '20.19.0 / 22.0.0',
          enginesClaimsSupport: false,
          detail: `CommonJS consumer ${r.service} on Node ${r.runMajor} cannot require() an ESM-only library.`,
        });
      }
    }
  }

  // D3: AST-verified runtime API features newer than oldest receiving consumer
  for (const feat of lib.apiFeatures) {
    if (oldestConsumer && feat.addedInMajor > oldestConsumer.major) {
      const claims = enginesFloor !== null ? enginesFloor <= oldestConsumer.major : true;
      findings.push({
        id: feat.id,
        severity: 'must-fix',
        confidence: 'REVIEW',
        file: feat.file,
        line: feat.line,
        api: feat.api,
        addedIn: feat.addedIn,
        enginesClaimsSupport: opts.proposedEngines ? (enginesFloor !== null && enginesFloor <= oldestConsumer.major) : claims,
        detail: `${feat.api} requires Node >= ${feat.addedIn}, newer than consumer ${oldestConsumer.service} on Node ${oldestConsumer.major}.`,
      });
    }
  }

  // D6: Library dependency floor check (or lockfile v1 -> inconclusive)
  if (oldestConsumer) {
    for (const dep of lib.dependencies) {
      if (dep.kind === 'dev' || !dep.enginesNode) continue;
      let ok = true;
      try { ok = semver.satisfies(`${oldestConsumer.major}.0.0`, dep.enginesNode); } catch { ok = false; }
      if (!ok) {
        findings.push({
          id: 'FLOOR-DEP-ENGINES',
          severity: 'requires-testing',
          confidence: 'REVIEW',
          file: 'package.json',
          line: 1,
          api: dep.name,
          addedIn: dep.enginesNode,
          enginesClaimsSupport: true,
          detail: `Library dependency ${dep.name} declares engines ${dep.enginesNode}, excluding consumer Node ${oldestConsumer.major}.`,
        });
      }
    }
  }

  let verdict: FloorReport['verdict'] = 'OK';
  if (findings.some((f) => f.severity === 'must-fix')) {
    verdict = 'REFUSE-AS-PATCH-OR-RELEASE-MAJOR';
  } else if (unknownConsumers.length > 0 || (lib.lockfilePartial && receiving.length > 0)) {
    verdict = 'INCONCLUSIVE';
  }

  const ways = [
    'Scope: this floor check covers the catalogued consumers only; uncatalogued external consumers cannot be observed offline.',
    ...(verdict === 'REFUSE-AS-PATCH-OR-RELEASE-MAJOR'
      ? ['Options: polyfill or avoid the newer API for the oldest consumer, wait until those consumers upgrade first (raise-floor), or publish a new semver major.']
      : []),
  ];

  return {
    schema: 1,
    kind: 'nexus-org-floor/1',
    library: lib.packageName ?? lib.service,
    proposedEngines: opts.proposedEngines ?? null,
    oldestConsumer,
    receiving,
    unknownConsumers,
    findings,
    verdict,
    ways,
  };
}
