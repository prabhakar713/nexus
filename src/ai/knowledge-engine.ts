/**
 * Structured Migration Knowledge Engine (Phase 3).
 *
 * Indexes verified Node.js KB entries (`loadKnowledgeBase`, `loadKbDetails`),
 * recipe catalog entries (`getRecipeCatalog`), and failure classifications,
 * strictly separating `verified` deterministic knowledge from `ai-suggested` hints.
 */

import { loadKbDetails, loadKnowledgeBase, type KbEntry } from '../kb/index.js';
import { getRecipeCatalog, type CatalogEntry } from '../recipes/catalog.js';

export type KnowledgeProvenance = 'verified' | 'ai-suggested';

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
}
