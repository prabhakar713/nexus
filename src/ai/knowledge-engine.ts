/**
 * Structured Migration Knowledge Engine (Phase 3).
 *
 * Indexes verified Node.js KB entries (`loadKnowledgeBase`, `loadKbDetails`),
 * recipe catalog entries (`getRecipeCatalog`), and failure classifications,
 * strictly separating `verified` deterministic knowledge from `ai-suggested` hints.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadKbDetails, loadKnowledgeBase, type KbEntry } from '../kb/index.js';
import { getRecipeCatalog, type CatalogEntry } from '../recipes/catalog.js';

export type KnowledgeProvenance = 'verified' | 'community' | 'ai-suggested';
export type ContinuousUpdateStage =
  | 'DISCOVERY'
  | 'SOURCE_VERIFICATION'
  | 'KNOWLEDGE_UPDATE'
  | 'FIXTURE_TESTING'
  | 'REVIEW'
  | 'APPROVAL'
  | 'RELEASE';

export interface KnowledgeUpdateProposal {
  id: string;
  stage: ContinuousUpdateStage;
  record: MigrationKnowledgeRecord;
  fixturePassed: boolean;
  reviewedBy?: string;
  approvedBy?: string;
}

export interface MigrationKnowledgeRecord {
  id: string;
  sourceVersion: number | null;
  targetVersion: number;
  affectedPackageOrApi: string;
  problemDescription: string;
  recommendedSolution: string;
  officialReference: string;
  confidence: 'high' | 'medium' | 'low';
  provenance: KnowledgeProvenance;
  applicableConditions: string[];
  verificationTests: string[];
  linkedRecipeId?: string;
}

export class MigrationKnowledgeEngine {
  private readonly records: MigrationKnowledgeRecord[] = [];
  private readonly aiSuggestions: MigrationKnowledgeRecord[] = [];

  constructor() {
    const kb = loadKnowledgeBase();
    const details = loadKbDetails();
    const catalog = getRecipeCatalog();

    for (const entry of kb.entries) {
      const det = details.entries[entry.id];
      const matchingRecipe = catalog.list().find((c) => c.detectRuleIds.some((r) => entry.detectRuleIds.includes(r)));
      this.records.push({
        id: entry.id,
        sourceVersion: entry.introducedIn ? Math.max(14, entry.introducedIn - 1) : null,
        targetVersion: entry.introducedIn ?? 24,
        affectedPackageOrApi: entry.category,
        problemDescription: entry.title,
        recommendedSolution: entry.action,
        officialReference: entry.source,
        confidence: entry.evidence === 'verified' ? 'high' : 'medium',
        provenance: 'verified',
        applicableConditions: det?.affectsSourceMajors
          ? [`Applies to source majors: ${det.affectsSourceMajors.join(', ')}`]
          : ['Applies across Node.js LTS transition'],
        verificationTests: matchingRecipe
          ? [`Run recipe fixture & regression tests for ${matchingRecipe.id}`]
          : ['Run syntax, typecheck, and integration test suite'],
        ...(matchingRecipe ? { linkedRecipeId: matchingRecipe.id } : {}),
      });
    }

    for (const r of catalog.list()) {
      if (this.records.some((rec) => rec.linkedRecipeId === r.id)) continue;
      this.records.push({
        id: `REC-${r.id}`,
        sourceVersion: r.appliesTo - 1,
        targetVersion: r.targetMajor,
        affectedPackageOrApi: r.moduleOrFramework,
        problemDescription: r.description,
        recommendedSolution: `Apply deterministic recipe ${r.id}`,
        officialReference: r.docsUrl,
        confidence: 'high',
        provenance: 'verified',
        applicableConditions: r.limitations,
        verificationTests: [`Verify ${r.id} idempotency and negative lookalike cases`],
        linkedRecipeId: r.id,
      });
    }
  }

  query(opts: {
    fromMajor?: number;
    toMajor?: number;
    topic?: string;
    includeAiSuggestions?: boolean;
  } = {}): MigrationKnowledgeRecord[] {
    const pool = opts.includeAiSuggestions
      ? [...this.records, ...this.aiSuggestions]
      : this.records;

    const topic = opts.topic?.trim().toLowerCase();
    return pool.filter((rec) => {
      if (opts.fromMajor !== undefined && rec.targetVersion <= opts.fromMajor) return false;
      if (opts.toMajor !== undefined && rec.targetVersion > opts.toMajor) return false;
      if (topic) {
        const hay = `${rec.id} ${rec.affectedPackageOrApi} ${rec.problemDescription} ${rec.recommendedSolution}`.toLowerCase();
        if (!hay.includes(topic)) return false;
      }
      return true;
    });
  }

  /**
   * Store an AI-generated suggestion separately from verified deterministic knowledge.
   */
  addAiSuggestion(record: Omit<MigrationKnowledgeRecord, 'provenance'>): MigrationKnowledgeRecord {
    const entry: MigrationKnowledgeRecord = { ...record, provenance: 'ai-suggested' };
    this.aiSuggestions.push(entry);
    return entry;
  }

  getVerifiedCount(): number {
    return this.records.length;
  }

  getAiSuggestionCount(): number {
    return this.aiSuggestions.length;
  }

  /** Persist AI-suggested & community records outside the repo (never auto-promotes to verified). */
  saveSuggestions(filePath: string): void {
    const abs = path.resolve(filePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, JSON.stringify(this.aiSuggestions, null, 2) + '\n', 'utf8');
  }

  loadSuggestions(filePath: string): number {
    const abs = path.resolve(filePath);
    if (!existsSync(abs)) return 0;
    const loaded = JSON.parse(readFileSync(abs, 'utf8')) as MigrationKnowledgeRecord[];
    let added = 0;
    for (const r of loaded) {
      if (!this.aiSuggestions.some((x) => x.id === r.id)) {
        this.aiSuggestions.push({ ...r, provenance: r.provenance === 'community' ? 'community' : 'ai-suggested' });
        added++;
      }
    }
    return added;
  }

  /** Advance a controlled continuous-intelligence knowledge proposal through verification gates. */
  advanceKnowledgeProposal(proposal: KnowledgeUpdateProposal, nextStage: ContinuousUpdateStage, actor?: string): KnowledgeUpdateProposal {
    if (nextStage === 'APPROVAL' && !proposal.fixturePassed) {
      throw new Error(`Cannot advance proposal ${proposal.id} to APPROVAL before FIXTURE_TESTING passes.`);
    }
    if (nextStage === 'RELEASE') {
      if (!proposal.approvedBy && !actor) {
        throw new Error(`Cannot release proposal ${proposal.id} without human approval.`);
      }
      const approvedBy = proposal.approvedBy ?? actor!;
      this.records.push({ ...proposal.record, provenance: 'verified' });
      return { ...proposal, stage: 'RELEASE', approvedBy };
    }
    return {
      ...proposal,
      stage: nextStage,
      ...(nextStage === 'REVIEW' && actor ? { reviewedBy: actor } : {}),
      ...(nextStage === 'APPROVAL' && actor ? { approvedBy: actor } : {}),
    };
  }
}
