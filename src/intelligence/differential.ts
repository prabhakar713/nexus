/**
 * Differential & Accuracy Benchmark Runner (Prompt 11 Sections 10 & 11).
 *
 * Evaluates NEXUS recipes against ground-truth positive, negative, and
 * idempotency fixtures to compute real accuracy, false-positive rate,
 * false-negative rate, and idempotency pass rate.
 */

import { getRecipe } from '../recipes/index.js';
import { rewriteText } from '../core/recipe.js';

export interface AccuracyCase {
  id: string;
  recipeId: string;
  file: string;
  input: string;
  /** True when the recipe SHOULD rewrite this input; false for lookalike/negative cases. */
  shouldChange: boolean;
  /** Optional substring expected in the transformed output when shouldChange is true. */
  expectedContains?: string;
}

export interface AccuracyBenchmarkReport {
  schema: 1;
  totalCases: number;
  correctCases: number;
  falsePositives: number;
  falseNegatives: number;
  idempotentCases: number;
  accuracyRate: number;
  falsePositiveRate: number;
  falseNegativeRate: number;
  idempotencyRate: number;
  failures: Array<{ id: string; recipeId: string; reason: string }>;
}

export function runAccuracyBenchmark(cases: readonly AccuracyCase[]): AccuracyBenchmarkReport {
  let correctCases = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let idempotentCases = 0;
  const failures: AccuracyBenchmarkReport['failures'] = [];

  for (const c of cases) {
    const recipe = getRecipe(c.recipeId);
    const pass1 = rewriteText(recipe.analyse.bind(recipe), c.file, c.input);
    const pass2 = rewriteText(recipe.analyse.bind(recipe), c.file, pass1.text);

    const changed = pass1.edits > 0 && pass1.text !== c.input;
    const isIdempotent = pass2.edits === 0 && pass2.text === pass1.text;
    if (isIdempotent) idempotentCases++;

    if (c.shouldChange) {
      if (!changed) {
        falseNegatives++;
        failures.push({ id: c.id, recipeId: c.recipeId, reason: 'Expected rewrite, but 0 edits occurred (false negative).' });
      } else if (c.expectedContains && !pass1.text.includes(c.expectedContains)) {
        falseNegatives++;
        failures.push({ id: c.id, recipeId: c.recipeId, reason: `Output missing expected substring "${c.expectedContains}".` });
      } else {
        correctCases++;
      }
    } else {
      if (changed) {
        falsePositives++;
        failures.push({ id: c.id, recipeId: c.recipeId, reason: 'Rewrote a negative/lookalike case (false positive).' });
      } else {
        correctCases++;
      }
    }
  }

  const total = cases.length || 1;
  return {
    schema: 1,
    totalCases: cases.length,
    correctCases,
    falsePositives,
    falseNegatives,
    idempotentCases,
    accuracyRate: Math.round((correctCases / total) * 10000) / 10000,
    falsePositiveRate: Math.round((falsePositives / total) * 10000) / 10000,
    falseNegativeRate: Math.round((falseNegatives / total) * 10000) / 10000,
    idempotencyRate: Math.round((idempotentCases / total) * 10000) / 10000,
    failures,
  };
}
