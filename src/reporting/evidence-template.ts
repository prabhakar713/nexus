/**
 * WS6.1 8-Field Evidence Template Enforcement for Migration Recommendations.
 */

import type { UnifiedFinding } from './intelligence-report.js';

export interface EightFieldEvidenceRecommendation {
  whatIsWrong: string;
  why: string;
  file: string;
  target: string;
  fix: string;
  safeToAutomate: boolean;
  risk: UnifiedFinding['risk']['overallRisk'];
  howToValidate: string;
}

export function toEightFieldEvidence(f: UnifiedFinding): EightFieldEvidenceRecommendation {
  return {
    whatIsWrong: f.explanation.whatDetected || f.title,
    why: f.explanation.whyItMatters || f.description,
    file: `${f.file}:${f.line}`,
    target: f.dependencyInfo ? `${f.dependencyInfo.name}@${f.dependencyInfo.installedVersion ?? 'declared'}` : f.ruleId,
    fix: f.explanation.recommendedSolution || f.remediation,
    safeToAutomate: f.remediationClass === 'automatically-fixable',
    risk: f.risk.overallRisk,
    howToValidate: f.explanation.howToVerify || 'Run unit tests and isolated target runtime validation.',
  };
}
