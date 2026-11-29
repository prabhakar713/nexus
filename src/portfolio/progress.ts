/**
 * Enterprise Modernization Progress Intelligence & Redacted Exports (Phase 12 Stages E-F).
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';
import type { PortfolioCatalog } from './catalog.js';
import { assertTenantAccess } from './tenant.js';

export type ProgressLifecycleStage =
  | 'scanned'
  | 'planned'
  | 'transformed'
  | 'build-passed'
  | 'tests-passed'
  | 'runtime-validated'
  | 'approved'
  | 'production-confirmed';

export interface AppProgressState {
  appId: string;
  orgId: string;
  stage: ProgressLifecycleStage;
  blocked: boolean;
  failed: boolean;
  updatedAt: string;
}

export class PortfolioProgressTracker {
  private readonly states = new Map<string, AppProgressState>();
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const raw = JSON.parse(readFileSync(this.storePath, 'utf8')) as AppProgressState[];
      for (const s of raw) this.states.set(s.appId, s);
    }
  }

  record(state: AppProgressState): void {
    const existing = this.states.get(state.appId);
    if (existing) assertTenantAccess(state.orgId, existing.orgId);
    this.states.set(state.appId, state);
    if (this.storePath) {
      const abs = path.resolve(this.storePath);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeOutputAtomic(abs, Buffer.from(JSON.stringify([...this.states.values()], null, 2) + '\n', 'utf8'));
    }
  }

  summarize(orgId: string, totalDiscoveredApps: number) {
    const items = [...this.states.values()].filter((s) => s.orgId === orgId);
    const denom = Math.max(1, totalDiscoveredApps);
    const productionConfirmed = items.filter((s) => s.stage === 'production-confirmed').length;
    const transformedOnly = items.filter((s) => s.stage === 'transformed').length;
    const failed = items.filter((s) => s.failed).length;
    const blocked = items.filter((s) => s.blocked).length;

    return {
      orgId,
      totalDiscoveredApps,
      assessedApps: items.length,
      transformedOnly,
      productionConfirmed,
      failed,
      blocked,
      productionCompletionPct: Number(((productionConfirmed / denom) * 100).toFixed(2)),
    };
  }
}

/**
 * Export redacted portfolio inventory as JSON or CSV (never includes source code).
 */
export function exportPortfolioReport(
  catalog: PortfolioCatalog,
  orgId: string,
  format: 'json' | 'csv',
): string {
  const repos = catalog.listRepositories(orgId);
  const redacted = repos.map((r) => ({
    id: r.id,
    orgId: r.orgId,
    name: r.name,
    nodeMajor: r.nodeMajor,
    packageManager: r.packageManager,
    frameworks: r.frameworks.join(';'),
    accessible: r.accessible,
    lastScannedAt: r.lastScannedAt,
  }));

  if (format === 'json') {
    return JSON.stringify({ schema: 1, orgId, repositories: redacted }, null, 2);
  }

  const header = 'id,orgId,name,nodeMajor,packageManager,frameworks,accessible,lastScannedAt';
  const rows = redacted.map((r) =>
    [r.id, r.orgId, r.name, r.nodeMajor, r.packageManager, `"${r.frameworks}"`, r.accessible, r.lastScannedAt].join(','),
  );
  return [header, ...rows].join('\n') + '\n';
}
