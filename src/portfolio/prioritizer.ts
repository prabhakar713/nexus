/**
 * Enterprise Modernization Prioritization & Effort Estimation (Phase 12 Stage D).
 *
 * Explicitly separates technical urgency from business criticality and
 * breaks down effort into automated execution, review, manual remediation,
 * testing, and deployment without fabricating cost savings.
 */

import { NODE_RELEASE_CATALOG } from '../intelligence/version-model.js';
import type { ApplicationRecord, PortfolioCatalog, PortfolioRepository } from './catalog.js';

export interface PrioritizationWeights {
  eolRuntime: number;
  vulnerableDeps: number;
  nativeAddons: number;
  centrality: number;
  businessCriticality: number;
}

export const DEFAULT_PRIORITIZATION_WEIGHTS: PrioritizationWeights = {
  eolRuntime: 35,
  vulnerableDeps: 30,
  nativeAddons: 20,
  centrality: 15,
  businessCriticality: 40,
};

export type ModernizationBucket =
  | 'immediate-attention'
  | 'automated-candidate'
  | 'specialist-required'
  | 'blocked-upstream'
  | 'pilot-candidate';

export interface PrioritizedApplication {
  appId: string;
  appName: string;
  orgId: string;
  technicalPriorityScore: number;
  businessPriorityScore: number;
  combinedScore: number;
  bucket: ModernizationBucket;
  reasons: string[];
}

export interface PortfolioEffortBreakdown {
  appId: string;
  automatedExecutionHours: number;
  engineeringReviewHours: number;
  manualRemediationHours: number;
  testingHours: number;
  deploymentHours: number;
  totalEstimatedHours: number;
  confidence: 'low' | 'medium' | 'high';
  assumptions: string[];
}

export function prioritizePortfolio(
  catalog: PortfolioCatalog,
  orgId: string,
  weights: PrioritizationWeights = DEFAULT_PRIORITIZATION_WEIGHTS,
): PrioritizedApplication[] {
  const apps = catalog.listApplications(orgId);
  const reposById = new Map(catalog.listRepositories(orgId).map((r) => [r.id, r]));
  const rels = catalog.listRelationships(orgId);

  const results: PrioritizedApplication[] = apps.map((app) => {
    const appRepos = app.repoIds.map((id) => reposById.get(id)).filter((r): r is PortfolioRepository => Boolean(r));
    const reasons: string[] = [];
    let tech = 0;

    const hasEol = appRepos.some((r) => (NODE_RELEASE_CATALOG[r.nodeMajor]?.status ?? 'eol') === 'eol');
    if (hasEol) {
      tech += weights.eolRuntime;
      reasons.push('Runs on EOL Node.js version');
    }

    const vulnCount = appRepos.reduce((s, r) => s + r.directDeps.filter((d) => d.vulnerable).length, 0);
    if (vulnCount > 0) {
      tech += Math.min(weights.vulnerableDeps, vulnCount * 10);
      reasons.push(`${vulnCount} vulnerable direct dependency(ies)`);
    }

    const nativeCount = appRepos.reduce((s, r) => s + r.directDeps.filter((d) => d.native).length, 0);
    if (nativeCount > 0) {
      tech += weights.nativeAddons;
      reasons.push(`${nativeCount} native addon(s) require rebuild/verification`);
    }

    const inboundRefs = rels.filter((rel) => rel.toId === app.id).length;
    if (inboundRefs > 0) {
      tech += Math.min(weights.centrality, inboundRefs * 5);
      reasons.push(`Shared by ${inboundRefs} downstream relationship(s)`);
    }

    const critFactor = app.criticality === 'critical' ? 1 : app.criticality === 'high' ? 0.75 : app.criticality === 'medium' ? 0.5 : 0.25;
    const biz = Math.round(critFactor * weights.businessCriticality);

    const blockedUpstream = rels.some((rel) => rel.fromId === app.id && rel.relationType === 'depends-on');
    let bucket: ModernizationBucket = 'automated-candidate';
    if (blockedUpstream && inboundRefs === 0) bucket = 'blocked-upstream';
    else if (nativeCount > 0) bucket = 'specialist-required';
    else if (hasEol && app.criticality === 'critical') bucket = 'immediate-attention';
    else if (app.criticality === 'low' && !blockedUpstream) bucket = 'pilot-candidate';

    return {
      appId: app.id,
      appName: app.name,
      orgId,
      technicalPriorityScore: Math.min(100, tech),
      businessPriorityScore: Math.min(100, biz),
      combinedScore: Math.min(100, Math.round((tech + biz) / 1.4)),
      bucket,
      reasons,
    };
  });

  return results.sort((a, b) => b.combinedScore - a.combinedScore);
}

export function estimateApplicationEffort(
  app: ApplicationRecord,
  repos: PortfolioRepository[],
  opts: { historicalMultiplier?: number } = {},
): PortfolioEffortBreakdown {
  const mult = opts.historicalMultiplier ?? 1;
  const repoCount = Math.max(1, repos.length);
  const nativeCount = repos.reduce((s, r) => s + r.directDeps.filter((d) => d.native).length, 0);
  const vulnCount = repos.reduce((s, r) => s + r.directDeps.filter((d) => d.vulnerable).length, 0);

  const automatedExecutionHours = Number((0.25 * repoCount).toFixed(2));
  const engineeringReviewHours = Number((1.5 * repoCount * mult).toFixed(2));
  const manualRemediationHours = Number(((nativeCount * 4 + vulnCount * 1.5) * mult).toFixed(2));
  const testingHours = Number(((app.criticality === 'critical' ? 6 : 2) * repoCount * mult).toFixed(2));
  const deploymentHours = Number(((app.environments.length || 1) * 1 * mult).toFixed(2));

  return {
    appId: app.id,
    automatedExecutionHours,
    engineeringReviewHours,
    manualRemediationHours,
    testingHours,
    deploymentHours,
    totalEstimatedHours: Number(
      (automatedExecutionHours + engineeringReviewHours + manualRemediationHours + testingHours + deploymentHours).toFixed(2),
    ),
    confidence: opts.historicalMultiplier ? 'high' : 'medium',
    assumptions: [
      `Covers ${repoCount} repository(ies) and ${app.environments.length || 1} environment(s).`,
      opts.historicalMultiplier ? `Calibrated with historical multiplier ${mult}.` : 'Uses default baseline effort coefficients.',
    ],
  };
}
