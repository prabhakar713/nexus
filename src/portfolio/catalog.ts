/**
 * Enterprise Repository Discovery, Application/Service Catalog & Technology Inventory (Phase 12 Stages B-C).
 *
 * - Supports N:M mapping (monorepos with multiple apps; apps spanning multiple repos)
 * - Supports incremental discovery & temporarily inaccessible repositories
 * - Separates confirmed, inferred, user-provided, and unknown relationships
 * - Maintains O(1) inverted indices for 1,000 - 10,000+ repository portfolios
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';
import { NODE_RELEASE_CATALOG } from '../intelligence/version-model.js';
import { assertTenantAccess } from './tenant.js';

export type RelationshipProvenance = 'confirmed' | 'inferred' | 'user-provided' | 'unknown';
export type DiscoverySource = 'github' | 'gitlab' | 'bitbucket' | 'azure-devops' | 'self-hosted-git' | 'manual' | 'nexus-record';

export interface PortfolioRepository {
  id: string;
  orgId: string;
  projectId: string;
  name: string;
  source: DiscoverySource;
  defaultBranch: string;
  commitSha?: string;
  accessible: boolean;
  scanFailureReason?: string;
  nodeMajor: number;
  nodeExact?: string;
  packageManager: 'npm' | 'pnpm' | 'yarn';
  frameworks: string[];
  directDeps: Array<{ name: string; version: string; vulnerable?: boolean; deprecated?: boolean; native?: boolean }>;
  buildTools: string[];
  testFrameworks: string[];
  hasDocker: boolean;
  hasK8s: boolean;
  cicdPlatforms: string[];
  lastScannedAt: string;
  lastObservedAt: string;
  confidence: number;
}

export interface ApplicationRecord {
  id: string;
  orgId: string;
  name: string;
  owningTeamId: string;
  criticality: 'low' | 'medium' | 'high' | 'critical';
  repoIds: string[];
  serviceIds: string[];
  environments: string[];
}

export interface ServiceRecord {
  id: string;
  orgId: string;
  appId: string;
  repoId: string;
  name: string;
  runtimeEnvironment: string;
  apis: string[];
  databases: string[];
  messaging: string[];
}

export interface PortfolioRelationship {
  id: string;
  orgId: string;
  fromKind: 'repository' | 'application' | 'service';
  fromId: string;
  toKind: 'repository' | 'application' | 'service' | 'package' | 'database' | 'messaging';
  toId: string;
  relationType: 'depends-on' | 'calls-api' | 'reads-db' | 'publishes-to' | 'shares-library';
  provenance: RelationshipProvenance;
  confidence: number;
  evidence: string;
  lastVerifiedAt: string;
}

export class PortfolioCatalog {
  private readonly repos = new Map<string, PortfolioRepository>();
  private readonly apps = new Map<string, ApplicationRecord>();
  private readonly services = new Map<string, ServiceRecord>();
  private readonly relations = new Map<string, PortfolioRelationship>();
  private readonly byOrgRepos = new Map<string, Set<string>>();
  private readonly byOrgApps = new Map<string, Set<string>>();
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const snap = JSON.parse(readFileSync(this.storePath, 'utf8')) as {
        repos?: PortfolioRepository[];
        apps?: ApplicationRecord[];
        services?: ServiceRecord[];
        relations?: PortfolioRelationship[];
      };
      for (const r of snap.repos ?? []) this.indexRepo(r);
      for (const a of snap.apps ?? []) this.indexApp(a);
      for (const s of snap.services ?? []) this.services.set(s.id, s);
      for (const rel of snap.relations ?? []) this.relations.set(rel.id, rel);
    }
  }

  private indexRepo(repo: PortfolioRepository): void {
    this.repos.set(repo.id, repo);
    const set = this.byOrgRepos.get(repo.orgId) ?? new Set<string>();
    set.add(repo.id);
    this.byOrgRepos.set(repo.orgId, set);
  }

  private indexApp(app: ApplicationRecord): void {
    this.apps.set(app.id, app);
    const set = this.byOrgApps.get(app.orgId) ?? new Set<string>();
    set.add(app.id);
    this.byOrgApps.set(app.orgId, set);
  }

  private persist(): void {
    if (!this.storePath) return;
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeOutputAtomic(
      abs,
      Buffer.from(
        JSON.stringify(
          {
            schema: 1,
            repos: [...this.repos.values()],
            apps: [...this.apps.values()],
            services: [...this.services.values()],
            relations: [...this.relations.values()],
          },
          null,
          2,
        ) + '\n',
        'utf8',
      ),
    );
  }

  upsertRepository(repo: PortfolioRepository, opts: { incremental?: boolean } = {}): { skippedUnchanged: boolean; repo: PortfolioRepository } {
    const existing = this.repos.get(repo.id);
    if (existing) {
      assertTenantAccess(repo.orgId, existing.orgId);
      if (opts.incremental && existing.commitSha && existing.commitSha === repo.commitSha) {
        return { skippedUnchanged: true, repo: existing };
      }
    }
    this.indexRepo(repo);
    this.persist();
    return { skippedUnchanged: false, repo };
  }

  registerApplication(app: ApplicationRecord): void {
    this.indexApp(app);
    this.persist();
  }

  registerService(svc: ServiceRecord): void {
    this.services.set(svc.id, svc);
    this.persist();
  }

  addRelationship(rel: PortfolioRelationship): void {
    this.relations.set(rel.id, rel);
    this.persist();
  }

  confirmRelationship(orgId: string, relId: string, evidence: string, verifiedAt: string): PortfolioRelationship {
    const rel = this.relations.get(relId);
    if (!rel) throw new Error(`Relationship "${relId}" not found.`);
    assertTenantAccess(orgId, rel.orgId);
    const updated: PortfolioRelationship = {
      ...rel,
      provenance: 'confirmed',
      confidence: 1,
      evidence,
      lastVerifiedAt: verifiedAt,
    };
    this.relations.set(relId, updated);
    return updated;
  }

  listRepositories(actorOrgId: string, filter: { nodeMajor?: number; framework?: string; page?: number; limit?: number } = {}): PortfolioRepository[] {
    const ids = this.byOrgRepos.get(actorOrgId);
    if (!ids) return [];
    let items: PortfolioRepository[] = [];
    for (const id of ids) {
      const r = this.repos.get(id);
      if (!r) continue;
      if (filter.nodeMajor !== undefined && r.nodeMajor !== filter.nodeMajor) continue;
      if (filter.framework && !r.frameworks.includes(filter.framework)) continue;
      items.push(r);
    }
    if (filter.limit !== undefined) {
      const page = Math.max(1, filter.page ?? 1);
      const start = (page - 1) * filter.limit;
      items = items.slice(start, start + filter.limit);
    }
    return items;
  }

  listApplications(actorOrgId: string): ApplicationRecord[] {
    const ids = this.byOrgApps.get(actorOrgId);
    if (!ids) return [];
    return [...ids].map((id) => this.apps.get(id)!).filter(Boolean);
  }

  listServices(actorOrgId: string): ServiceRecord[] {
    return [...this.services.values()].filter((s) => s.orgId === actorOrgId);
  }

  listRelationships(actorOrgId: string, provenance?: RelationshipProvenance): PortfolioRelationship[] {
    return [...this.relations.values()].filter(
      (r) => r.orgId === actorOrgId && (!provenance || r.provenance === provenance),
    );
  }

  summarizeTechnologyInventory(actorOrgId: string) {
    const repos = this.listRepositories(actorOrgId);
    const byNodeMajor: Record<string, number> = {};
    const unsupportedEolRepos: string[] = [];
    const byFramework: Record<string, number> = {};
    let vulnerableDepsCount = 0;
    let nativeDepsCount = 0;

    for (const r of repos) {
      const key = String(r.nodeMajor);
      byNodeMajor[key] = (byNodeMajor[key] ?? 0) + 1;
      const meta = NODE_RELEASE_CATALOG[r.nodeMajor];
      if (!meta || meta.status === 'eol') unsupportedEolRepos.push(r.id);
      for (const fw of r.frameworks) byFramework[fw] = (byFramework[fw] ?? 0) + 1;
      for (const d of r.directDeps) {
        if (d.vulnerable) vulnerableDepsCount++;
        if (d.native) nativeDepsCount++;
      }
    }

    return {
      orgId: actorOrgId,
      totalRepos: repos.length,
      inaccessibleRepos: repos.filter((r) => !r.accessible).length,
      byNodeMajor,
      unsupportedEolRepos,
      byFramework,
      vulnerableDepsCount,
      nativeDepsCount,
    };
  }
}
