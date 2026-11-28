/**
 * Risk scoring: maps (severity × confidence) → RiskLevel.
 *
 * The matrix is intentional: high severity with low confidence is still Medium
 * because the analyser cannot be sure the code path is reachable.
 */

import type { Confidence } from '../core/confidence.js';
import type { CompatSeverity, RiskLevel } from './types.js';

type SeverityKey = CompatSeverity;
type ConfidenceKey = Confidence | 'none'; // 'none' for KB-only rules with no AST finding

const MATRIX: Record<SeverityKey, Record<ConfidenceKey, RiskLevel>> = {
  'must-fix': {
    SAFE:    'Critical',
    REVIEW:  'High',
    UNPROVEN: 'Medium',
    none:    'High',
  },
  'requires-testing': {
    SAFE:    'High',
    REVIEW:  'High',
    UNPROVEN: 'Medium',
    none:    'Medium',
  },
  'verify': {
    SAFE:    'Medium',
    REVIEW:  'Medium',
    UNPROVEN: 'Low',
    none:    'Low',
  },
  'recommended': {
    SAFE:    'Low',
    REVIEW:  'Low',
    UNPROVEN: 'Informational',
    none:    'Informational',
  },
};

/**
 * Returns the composite RiskLevel for a given severity and confidence.
 *
 * @param severity  — from the KB classification or detect rule
 * @param confidence — AST binding confidence ('SAFE'|'REVIEW'|'UNPROVEN'), or
 *                    'none' for KB-only project-level entries that have no AST finding
 */
export function scoreRisk(severity: CompatSeverity, confidence: Confidence | 'none'): RiskLevel {
  return MATRIX[severity][confidence];
}

/** Map KB classification strings to the internal CompatSeverity. */
export function classificationToSeverity(classification: string): CompatSeverity {
  switch (classification) {
    case 'must-fix':          return 'must-fix';
    case 'requires-testing':  return 'requires-testing';
    case 'recommended':       return 'recommended';
    case 'no-action':
    default:                  return 'recommended';
  }
}
