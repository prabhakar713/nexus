import { loadAllFacts } from './graph.js';

export type ContractMismatchKind = 'call-without-provider' | 'code-not-in-spec' | 'spec-not-in-code';

export interface ContractMismatch {
  kind: ContractMismatchKind;
  service: string;
  method: string;
  route: string;
  file: string;
  line: number | null;
  confidence: 'REVIEW' | 'UNPROVEN';
}

export interface ContractWireHazard {
  edge: { consumer: string; provider: string };
  kbId: string;
  detail: string;
}

export interface ContractsReport {
  schema: 1;
  kind: 'nexus-org-contracts/1';
  providers: Array<{ service: string; openApiCount: number; codeRouteCount: number }>;
  consumers: Array<{ service: string; callCount: number }>;
  mismatches: ContractMismatch[];
  hazards: ContractWireHazard[];
  complete: boolean;
}

const HEALTH_ROUTES = new Set(['/health', '/healthz', '/ready', '/readyz', '/live', '/livez', '/metrics']);

export function checkOrgContracts(orgDir: string): ContractsReport {
  const { facts } = loadAllFacts(orgDir);
  const providers: ContractsReport['providers'] = [];
  const consumers: ContractsReport['consumers'] = [];
  const mismatches: ContractMismatch[] = [];
  const hazards: ContractWireHazard[] = [];

  const allProviderOps = new Set<string>();
  const providerServiceByOp = new Map<string, string>();

  for (const f of facts) {
    if (f.openApiOps.length > 0 || f.codeRoutes.length > 0) {
      providers.push({
        service: f.service,
        openApiCount: f.openApiOps.length,
        codeRouteCount: f.codeRoutes.length,
      });

      const specSet = new Set(f.openApiOps.map((o) => `${o.method} ${o.route}`));
      const codeSet = new Set(f.codeRoutes.map((r) => `${r.method} ${r.route}`));

      for (const k of specSet) {
        allProviderOps.add(k);
        providerServiceByOp.set(k, f.service);
        if (!codeSet.has(k)) {
          const [method, ...rest] = k.split(' ');
          mismatches.push({
            kind: 'spec-not-in-code',
            service: f.service,
            method: method!,
            route: rest.join(' '),
            file: 'openapi.json',
            line: null,
            confidence: 'REVIEW',
          });
        }
      }

      for (const r of f.codeRoutes) {
        const k = `${r.method} ${r.route}`;
        allProviderOps.add(k);
        providerServiceByOp.set(k, f.service);
        if (f.openApiOps.length > 0 && !specSet.has(k) && !HEALTH_ROUTES.has(r.route)) {
          mismatches.push({
            kind: 'code-not-in-spec',
            service: f.service,
            method: r.method,
            route: r.route,
            file: r.file,
            line: r.line,
            confidence: 'REVIEW',
          });
        }
      }
    }
  }

  for (const f of facts) {
    if (f.httpCalls.length === 0) continue;
    consumers.push({ service: f.service, callCount: f.httpCalls.length });
    const matchedProviders = new Set<string>();

    for (const call of f.httpCalls) {
      const k = `${call.method} ${call.route}`;
      const prov = providerServiceByOp.get(k);
      if (!prov) {
        mismatches.push({
          kind: 'call-without-provider',
          service: f.service,
          method: call.method,
          route: call.route,
          file: call.file,
          line: call.line,
          confidence: 'UNPROVEN',
        });
      } else {
        matchedProviders.add(prov);
      }
    }

    for (const provName of [...matchedProviders].sort()) {
      const prov = facts.find((x) => x.service === provName);
      if (prov && prov.runMajor !== null && prov.runMajor < 19 && f.service !== prov.service) {
        hazards.push({
          edge: { consumer: f.service, provider: prov.service },
          kbId: 'KB-055',
          detail: 'HTTP/1.1 keepAliveTimeout / headersTimeout mismatch when one side moves to Node 19–24 while the peer stays on <=18.',
        });
        hazards.push({
          edge: { consumer: f.service, provider: prov.service },
          kbId: 'KB-070',
          detail: 'Host-header / strict llhttp parser differences across Node 14–18 vs 20–24 over internal HTTP.',
        });
      }
    }
  }

  mismatches.sort((a, b) =>
    a.kind.localeCompare(b.kind)
    || a.service.localeCompare(b.service)
    || `${a.method} ${a.route}`.localeCompare(`${b.method} ${b.route}`),
  );

  return {
    schema: 1,
    kind: 'nexus-org-contracts/1',
    providers,
    consumers,
    mismatches,
    hazards,
    complete: facts.every((f) => f.level !== 'light'),
  };
}
