/**
 * Controlled AI & Custom Recipe Governance Lifecycle (Phase 4).
 *
 * Strictly separates:
 *   suggested -> experimental -> validated -> approved -> deprecated
 * Unapproved recipes can NEVER enter the production approved registry.
 */

import { createHash } from 'node:crypto';
import { assertAuthorized, type EnterpriseRole } from '../control-plane/rbac.js';

export type RecipeLifecycleStage =
  | 'proposed'
  | 'suggested'
  | 'experimental'
  | 'validating'
  | 'validated'
  | 'approved'
  | 'deprecated'
  | 'rejected'
  | 'disabled';
export type RecipeTrustTier = 'built-in' | 'org-approved' | 'third-party' | 'experimental' | 'ai-suggested';

export interface RecipeHistoryEvent {
  stage: RecipeLifecycleStage;
  actor?: string;
  note?: string;
  at: string;
}

export interface GovernedRecipeProposal {
  id: string;
  version: string;
  description: string;
  stage: RecipeLifecycleStage;
  trustTier?: RecipeTrustTier;
  sourceProvenance: 'ai-suggested' | 'author-created';
  proposedBy?: string;
  integritySha256?: string;
  fixtureTestPassed: boolean;
  falsePositivesCount: number;
  falseNegativesCount: number;
  confidence: number;
  qualityScore?: number;
  knownLimitations?: string[];
  approvedBy?: string;
  releaseHistory?: RecipeHistoryEvent[];
}

export interface RecipeGovernanceStore {
  load(): GovernedRecipeProposal[];
  save(items: GovernedRecipeProposal[]): void;
}

export class RecipeGovernanceRegistry {
  private readonly items = new Map<string, GovernedRecipeProposal>();
  private readonly store?: RecipeGovernanceStore;

  constructor(store?: RecipeGovernanceStore) {
    this.store = store;
    if (this.store) {
      for (const r of this.store.load()) {
        this.items.set(r.id, r);
      }
    }
  }

  private persist(): void {
    if (this.store) {
      this.store.save([...this.items.values()]);
    }
  }

  propose(input: Omit<GovernedRecipeProposal, 'stage' | 'fixtureTestPassed' | 'falsePositivesCount' | 'falseNegativesCount'>): GovernedRecipeProposal {
    const rec: GovernedRecipeProposal = {
      ...input,
      stage: 'suggested',
      fixtureTestPassed: false,
      falsePositivesCount: 0,
      falseNegativesCount: 0,
      releaseHistory: [{ stage: 'proposed', actor: input.proposedBy, at: 'seq:1' }],
    };
    this.items.set(rec.id, rec);
    this.persist();
    return rec;
  }

  startValidation(id: string, at?: string): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.stage = 'validating';
    const seq = (rec.releaseHistory?.length ?? 0) + 1;
    rec.releaseHistory = [...(rec.releaseHistory ?? []), { stage: 'validating', at: at ?? `seq:${seq}` }];
    this.persist();
    return rec;
  }

  reject(id: string, reason: string, actor?: string, at?: string): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.stage = 'rejected';
    const seq = (rec.releaseHistory?.length ?? 0) + 1;
    rec.releaseHistory = [...(rec.releaseHistory ?? []), { stage: 'rejected', actor, note: reason, at: at ?? `seq:${seq}` }];
    this.persist();
    return rec;
  }

  disable(id: string, reason: string, actor?: string, at?: string): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.stage = 'disabled';
    const seq = (rec.releaseHistory?.length ?? 0) + 1;
    rec.releaseHistory = [...(rec.releaseHistory ?? []), { stage: 'disabled', actor, note: reason, at: at ?? `seq:${seq}` }];
    this.persist();
    return rec;
  }

  promoteToExperimental(id: string): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.stage = 'experimental';
    this.persist();
    return rec;
  }

  recordValidation(
    id: string,
    result: { fixtureTestPassed: boolean; falsePositivesCount: number; falseNegativesCount: number; qualityScore?: number },
  ): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.fixtureTestPassed = result.fixtureTestPassed;
    rec.falsePositivesCount = result.falsePositivesCount;
    rec.falseNegativesCount = result.falseNegativesCount;
    if (result.qualityScore !== undefined) rec.qualityScore = result.qualityScore;
    if (result.fixtureTestPassed && result.falsePositivesCount === 0) {
      rec.stage = 'validated';
      const seq = (rec.releaseHistory?.length ?? 0) + 1;
      rec.releaseHistory = [...(rec.releaseHistory ?? []), { stage: 'validated', at: `seq:${seq}` }];
    }
    this.persist();
    return rec;
  }

  approve(
    id: string,
    actorRole: EnterpriseRole,
    actorId: string,
    opts: { allowSelfApproval?: boolean; expectedSourceText?: string } = {},
  ): GovernedRecipeProposal {
    assertAuthorized(actorRole, 'approve-high-risk');
    const rec = this.getOrThrow(id);
    if (rec.stage !== 'validated' || !rec.fixtureTestPassed) {
      throw new Error(`Recipe "${id}" must pass fixture validation before human approval.`);
    }
    if (!opts.allowSelfApproval && rec.proposedBy && rec.proposedBy === actorId) {
      throw new Error(`Separation of duties violation: proposer "${actorId}" cannot self-approve recipe "${id}".`);
    }
    if (rec.integritySha256 && opts.expectedSourceText !== undefined) {
      const actual = createHash('sha256').update(opts.expectedSourceText, 'utf8').digest('hex');
      if (actual !== rec.integritySha256) {
        throw new Error(`Integrity mismatch for recipe "${id}": expected ${rec.integritySha256}, got ${actual}.`);
      }
    }
    rec.stage = 'approved';
    rec.trustTier = rec.trustTier ?? 'org-approved';
    rec.approvedBy = actorId;
    const seq = (rec.releaseHistory?.length ?? 0) + 1;
    rec.releaseHistory = [...(rec.releaseHistory ?? []), { stage: 'approved', actor: actorId, at: `seq:${seq}` }];
    this.persist();
    return rec;
  }

  deprecate(id: string): GovernedRecipeProposal {
    const rec = this.getOrThrow(id);
    rec.stage = 'deprecated';
    this.persist();
    return rec;
  }

  listByStage(stage: RecipeLifecycleStage): GovernedRecipeProposal[] {
    return [...this.items.values()].filter((r) => r.stage === stage);
  }

  listAll(): GovernedRecipeProposal[] {
    return [...this.items.values()];
  }

  private getOrThrow(id: string): GovernedRecipeProposal {
    const rec = this.items.get(id);
    if (!rec) throw new Error(`Governed recipe proposal "${id}" not found.`);
    return rec;
  }
}
