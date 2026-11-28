/**
 * Bounded AI-Assisted Migration Advisor (Prompt 11 Section 13).
 *
 * Provides deterministic fallback guidance with secret redaction.
 * Any AI-generated or heuristic candidate transformation is explicitly tagged
 * `validated: false` until verified through `validateTransformation()`.
 */

import { redactSecrets } from '../core/egress.js';
import { validateTransformation } from '../healing/validator.js';

export interface BoundedGuidance {
  schema: 1;
  ruleId: string;
  explanation: string;
  candidateCode?: string;
  validated: boolean;
  requiresHumanApproval: boolean;
  source: 'deterministic-fallback' | 'ai-candidate';
}

export function buildBoundedGuidance(input: {
  ruleId: string;
  message: string;
  filePath?: string;
  beforeText?: string;
  candidateText?: string;
}): BoundedGuidance {
  const cleanMsg = redactSecrets(input.message);

  if (input.beforeText && input.candidateText && input.filePath) {
    const check = validateTransformation(input.filePath, input.beforeText, input.candidateText);
    return {
      schema: 1,
      ruleId: input.ruleId,
      explanation: check.valid
        ? `Candidate transformation passed syntax & export checks for ${input.ruleId}.`
        : `Candidate transformation REJECTED by validator: ${check.syntaxErrors[0] ?? check.semanticWarnings[0] ?? 'invalid'}`,
      candidateCode: check.valid ? check.resultingText : undefined,
      validated: check.valid,
      requiresHumanApproval: true,
      source: 'ai-candidate',
    };
  }

  return {
    schema: 1,
    ruleId: input.ruleId,
    explanation: `Deterministic guidance for ${input.ruleId}: ${cleanMsg}`,
    validated: false,
    requiresHumanApproval: true,
    source: 'deterministic-fallback',
  };
}
