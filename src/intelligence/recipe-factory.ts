/**
 * Universal Migration Recipe Factory & Test Factory (Phase 10 Stage E).
 *
 * Converts normalized compatibility changes into schema-validated recipe
 * proposals, runs isolated positive/negative/idempotency/formatting/adversarial
 * test fixtures, computes an evidence-based quality score, and submits
 * validated proposals to RecipeGovernanceRegistry for human approval.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { sanitizeUntrustedInput } from '../ai/safety.js';
import { RecipeGovernanceRegistry, type GovernedRecipeProposal } from '../recipes/governance.js';

export const RecipeCategorySchema = z.enum([
  'runtime-config',
  'builtin-api',
  'deprecated-api',
  'removed-api',
  'dependency-upgrade',
  'framework-migration',
  'typescript-migration',
  'module-system',
  'build-system',
  'test-tool',
  'native-addon',
  'docker-container',
  'cicd-config',
  'security-runtime',
  'performance',
]);

export const RecipeProposalSpecSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]{2,64}$/),
  name: z.string().min(3),
  description: z.string().min(5),
  category: RecipeCategorySchema,
  sourceVersionMin: z.number().int().min(10).max(26),
  targetVersionMin: z.number().int().min(12).max(28),
  languages: z.array(z.enum(['js', 'ts', 'mjs', 'cjs'])).min(1),
  moduleSystems: z.array(z.enum(['commonjs', 'esm', 'hybrid'])).min(1),
  risk: z.enum(['low', 'medium', 'high']),
  provenanceUrl: z.string().url().optional(),
  proposedBy: z.string().min(2),
  sourceProvenance: z.enum(['ai-suggested', 'author-created']),
  knownLimitations: z.array(z.string()).default([]),
});

export type RecipeProposalSpec = z.infer<typeof RecipeProposalSpecSchema>;

export interface RecipeFixtureCase {
  id: string;
  kind: 'positive' | 'negative' | 'adversarial';
  input: string;
  expectedOutput: string;
  preserveComment?: string;
}

export interface RecipeTestFactoryReport {
  totalFixtures: number;
  passedFixtures: number;
  falsePositivesCount: number;
  falseNegativesCount: number;
  idempotencyPassed: boolean;
  commentPreserved: boolean;
  qualityScore: number;
  allPassed: boolean;
  failures: Array<{ id: string; reason: string }>;
}

export function runUniversalRecipeTestFactory(
  transformText: (source: string) => string,
  fixtures: RecipeFixtureCase[],
): RecipeTestFactoryReport {
  let passedFixtures = 0;
  let falsePositivesCount = 0;
  let falseNegativesCount = 0;
  let idempotencyPassed = true;
  let commentPreserved = true;
  const failures: Array<{ id: string; reason: string }> = [];

  for (const fx of fixtures) {
    const out1 = transformText(fx.input);
    const out2 = transformText(out1);
    const isIdempotent = out2 === out1;
    if (!isIdempotent) idempotencyPassed = false;

    if (fx.preserveComment && !out1.includes(fx.preserveComment)) {
      commentPreserved = false;
    }

    if (fx.kind === 'positive') {
      if (out1 !== fx.expectedOutput) {
        falseNegativesCount++;
        failures.push({ id: fx.id, reason: 'Positive transform output did not match expectedOutput.' });
        continue;
      }
    } else {
      // Negative and adversarial cases must remain untouched (no-op)
      if (out1 !== fx.input) {
        falsePositivesCount++;
        failures.push({ id: fx.id, reason: `${fx.kind} fixture was unexpectedly modified.` });
        continue;
      }
    }

    if (!isIdempotent) {
      failures.push({ id: fx.id, reason: 'Second pass modified output (non-idempotent).' });
      continue;
    }
    passedFixtures++;
  }

  const total = Math.max(1, fixtures.length);
  const rawScore =
    (passedFixtures / total) * 80 +
    (idempotencyPassed ? 10 : 0) +
    (commentPreserved ? 10 : 0) -
    falsePositivesCount * 15;
  const qualityScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    totalFixtures: fixtures.length,
    passedFixtures,
    falsePositivesCount,
    falseNegativesCount,
    idempotencyPassed,
    commentPreserved,
    qualityScore,
    allPassed: failures.length === 0 && fixtures.length > 0,
    failures,
  };
}

export function createAndValidateRecipeProposal(
  rawSpec: unknown,
  transformText: (source: string) => string,
  fixtures: RecipeFixtureCase[],
  registry: RecipeGovernanceRegistry,
  sourceTextForHash: string,
): { proposal: GovernedRecipeProposal; testReport: RecipeTestFactoryReport } {
  const spec = RecipeProposalSpecSchema.parse(rawSpec);
  const cleanDesc = sanitizeUntrustedInput(spec.description).sanitized;
  const integritySha256 = createHash('sha256').update(sourceTextForHash, 'utf8').digest('hex');

  const proposal = registry.propose({
    id: spec.id,
    version: '1.0.0',
    description: cleanDesc,
    sourceProvenance: spec.sourceProvenance,
    proposedBy: spec.proposedBy,
    integritySha256,
    confidence: 0,
    knownLimitations: spec.knownLimitations,
  });

  registry.startValidation(spec.id);
  const testReport = runUniversalRecipeTestFactory(transformText, fixtures);

  if (!testReport.allPassed) {
    registry.reject(spec.id, testReport.failures.map((f) => f.reason).join('; '), 'recipe-test-factory');
  } else {
    proposal.confidence = testReport.qualityScore / 100;
    registry.recordValidation(spec.id, {
      fixtureTestPassed: true,
      falsePositivesCount: testReport.falsePositivesCount,
      falseNegativesCount: testReport.falseNegativesCount,
      qualityScore: testReport.qualityScore,
    });
  }

  return { proposal, testReport };
}
