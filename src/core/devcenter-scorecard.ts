import { TARGET_MAJOR } from './target.js';

export type RagStatus = 'green' | 'amber' | 'red';

export interface ServiceScoreInput {
  service: string;
  nodeMajor: number | null;
  mustFixCount: number;
  unprovenCount: number;
  securityFindings: number;
}

export interface ServiceScoreCard {
  service: string;
  runtime: RagStatus;
  codeBlockers: RagStatus;
  coverage: RagStatus;
  security: RagStatus;
  overall: RagStatus;
}

export interface DevCenterScorecard {
  targetMajor: number;
  totalServices: number;
  overallStatus: RagStatus;
  kpis: {
    runtimeGreen: number;
    codeBlockersRed: number;
    coverageAmber: number;
    securityRed: number;
  };
  services: ServiceScoreCard[];
}

function worstStatus(statuses: readonly RagStatus[]): RagStatus {
  if (statuses.includes('red')) return 'red';
  if (statuses.includes('amber')) return 'amber';
  return 'green';
}

/**
 * Compute deterministic DevCenter KPI cards across services (adapted from moderneinc/rewrite-devcenter).
 * Never stores or emits source code.
 */
export function buildDevCenterScorecard(inputs: readonly ServiceScoreInput[]): DevCenterScorecard {
  const services: ServiceScoreCard[] = inputs.map((s) => {
    const runtime: RagStatus =
      s.nodeMajor === null ? 'amber' : s.nodeMajor >= TARGET_MAJOR ? 'green' : s.nodeMajor >= 18 ? 'amber' : 'red';
    const codeBlockers: RagStatus = s.mustFixCount > 0 ? 'red' : 'green';
    const coverage: RagStatus = s.unprovenCount > 0 ? 'amber' : 'green';
    const security: RagStatus = s.securityFindings > 0 ? 'red' : 'green';
    const overall = worstStatus([runtime, codeBlockers, coverage, security]);
    return { service: s.service, runtime, codeBlockers, coverage, security, overall };
  });

  const overallStatus = services.length === 0 ? 'green' : worstStatus(services.map((s) => s.overall));

  return {
    targetMajor: TARGET_MAJOR,
    totalServices: services.length,
    overallStatus,
    kpis: {
      runtimeGreen: services.filter((s) => s.runtime === 'green').length,
      codeBlockersRed: services.filter((s) => s.codeBlockers === 'red').length,
      coverageAmber: services.filter((s) => s.coverage === 'amber').length,
      securityRed: services.filter((s) => s.security === 'red').length,
    },
    services,
  };
}
