import { containsCanary } from '../core/egress.js';

/**
 * Label rules of the governed memory (T45, SPEC 5.4 and guardrail G-M1): a label is a short ASCII phrase that names a fix ("url.parse to WHATWG URL").
 * Never free text from a service, never a path, never anything that looks like a secret. A rejected label is never echoed.
 */

export const LABEL_RE = /^[A-Za-z0-9 ._:/()+>-]{1,80}$/;
export const DEFAULT_MAX_LABEL = 80;

/** A character set a secret can hide in: used for "does this word look like a token". */
const SECRET_PREFIXES = ['sk_', 'pk_', 'ghp_', 'gho_', 'AKIA', 'eyJ', 'xoxb-', 'xoxp-', 'glpat-', 'Bearer'];

/** SL-4 of the SPEC: a segment is secret-like when it is long and mixed, long hex, long base64-like, starts like a known token, or holds a canary. */
export function isSecretLikeSegment(seg: string): boolean {
  if (seg === '') return false;
  if (seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg) && /[A-Za-z]/.test(seg) && /[0-9]/.test(seg)) return true;
  if (/^[0-9a-fA-F]{32,}$/.test(seg)) return true;
  if (/^[A-Za-z0-9+/_-]{40,}={0,2}$/.test(seg)) return true;
  if (SECRET_PREFIXES.some((p) => seg.startsWith(p))) return true;
  return containsCanary(seg);
}

export type LabelProblem = 'LENGTH' | 'CHARACTERS' | 'PATH_LIKE' | 'SECRET_LIKE';

/** null when the label is acceptable, else the reason class (never the label). */
export function checkLabel(label: unknown, maxLength: number = DEFAULT_MAX_LABEL): LabelProblem | null {
  if (typeof label !== 'string') return 'CHARACTERS';
  if (label.length < 1 || label.length > maxLength) return 'LENGTH';
  if (!LABEL_RE.test(label)) return 'CHARACTERS';
  if (label.includes('..') || label.startsWith('/') || /(^|[\s(])[A-Za-z]:[\\/]/.test(label) || label.includes('\\')) return 'PATH_LIKE';
  if (containsCanary(label)) return 'SECRET_LIKE';
  for (const word of label.split(/[\s/()]+/)) if (isSecretLikeSegment(word)) return 'SECRET_LIKE';
  return null;
}

export const isLabel = (label: unknown, maxLength: number = DEFAULT_MAX_LABEL): label is string => checkLabel(label, maxLength) === null;
