import type { Confidence } from '../core/confidence.js';
import type { Severity } from './rules.js';
import { ruleById } from './rules.js';

/**
 * Whether the evidence is strong enough to treat a hit as a migration issue for this hop.
 * This is not severity. A must-fix rule with REVIEW or UNPROVEN evidence is not confirmed.
 */
export type ValidationStatus = 'confirmed' | 'likely' | 'needs-review' | 'not-applicable' | 'unable-to-validate';

export interface ValidationInput {
  ruleId: string;
  severity: Severity;
  confidence: Confidence;
}

export interface ValidationResult {
  status: ValidationStatus;
  /** Major where this rule's documented change starts. Null when the rule id is not in the catalogue. */
  sinceMajor: number | null;
  /** Official page cited by the rule. Null when the rule id is not in the catalogue. */
  source: string | null;
  reason: string;
}

/**
 * Decide a validation status from the rule catalogue and the hop.
 * `sinceMajor` is the major the rule's own message cites. It is not re-derived here.
 * A target below that major has not reached the documented change, so the hit is not applicable to this hop.
 */
export function validateHit(finding: ValidationInput, hop: { sourceMajor: number | null; targetMajor: number }): ValidationResult {
  const rule = ruleById(finding.ruleId);
  if (!rule) {
    return {
      status: 'unable-to-validate',
      sinceMajor: null,
      source: null,
      reason: `No catalogue entry for ${finding.ruleId}.`,
    };
  }
  if (!Number.isInteger(hop.targetMajor) || hop.targetMajor < 0) {
    return {
      status: 'unable-to-validate',
      sinceMajor: rule.sinceMajor,
      source: rule.source,
      reason: 'Target major is not a whole number.',
    };
  }
  if (finding.confidence === 'UNPROVEN') {
    return {
      status: 'unable-to-validate',
      sinceMajor: rule.sinceMajor,
      source: rule.source,
      reason: 'The binding or the arguments could not be resolved.',
    };
  }
  if (hop.targetMajor < rule.sinceMajor) {
    return {
      status: 'not-applicable',
      sinceMajor: rule.sinceMajor,
      source: rule.source,
      reason: `${finding.ruleId} cites a change in Node ${rule.sinceMajor}. Target Node ${hop.targetMajor} is earlier, so this hop does not reach that change.`,
    };
  }
  if (finding.confidence === 'REVIEW') {
    return {
      status: 'needs-review',
      sinceMajor: rule.sinceMajor,
      source: rule.source,
      reason: `Target Node ${hop.targetMajor} is at or after Node ${rule.sinceMajor}, but the binding is REVIEW. Severity stays ${finding.severity} and is not treated as confirmed.`,
    };
  }
  if (finding.severity === 'must-fix') {
    return {
      status: 'confirmed',
      sinceMajor: rule.sinceMajor,
      source: rule.source,
      reason: `SAFE binding, must-fix, and target Node ${hop.targetMajor} is at or after Node ${rule.sinceMajor}.`,
    };
  }
  const sourceNote = hop.sourceMajor === null ? 'Source major was not supplied.' : `Source major is Node ${hop.sourceMajor}.`;
  return {
    status: 'likely',
    sinceMajor: rule.sinceMajor,
    source: rule.source,
    reason: `SAFE binding. The rule is ${finding.severity}, not a confirmed removal. ${sourceNote}`,
  };
}

/** Drop a later hit that has the same file, line, rule and message. Annotate each survivor. */
export function annotateFindings<T extends ValidationInput & { file: string; line: number; message: string }>(
  findings: readonly T[],
  hop: { sourceMajor: number | null; targetMajor: number },
): { findings: Array<T & { validation: ValidationStatus; sinceMajor: number | null }>; duplicatesCollapsed: number } {
  const seen = new Set<string>();
  const out: Array<T & { validation: ValidationStatus; sinceMajor: number | null }> = [];
  let duplicatesCollapsed = 0;
  for (const f of findings) {
    const column = 'column' in f && typeof f.column === 'number' ? f.column : '';
    const key = `${f.file}\0${f.line}\0${column}\0${f.ruleId}\0${f.message}`;
    if (seen.has(key)) { duplicatesCollapsed++; continue; }
    seen.add(key);
    const judged = validateHit(f, hop);
    out.push({ ...f, validation: judged.status, sinceMajor: judged.sinceMajor });
  }
  return { findings: out, duplicatesCollapsed };
}
