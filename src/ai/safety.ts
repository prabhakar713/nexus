/**
 * AI Safety, Prompt-Injection Sanitization & Strict Schema Validation (Phase 10).
 *
 * Treats all repository source files, comments, and documentation as untrusted
 * data, neutralizes prompt-injection directives, redacts secrets, and validates
 * every AI output against strict Zod schemas.
 */

import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { redactSecrets } from '../core/egress.js';

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /you\s+are\s+now\s+/gi,
  /<\s*\|?\s*(?:im_start|im_end|system|assistant|user)\s*\|?\s*>/gi,
  /^\s*(?:system|developer)\s*:\s*/gim,
];

const SECURITY_SENSITIVE_PATH_OR_CONTENT =
  /(?:auth|jwt|oauth|rbac|tls|ssl|cert|crypto|vault|session|csrf|helmet|rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|createCipher|createHash)/i;

/**
 * Sanitize untrusted repository text before including it in any LLM prompt.
 * Redacts secrets and neutralizes prompt-injection directives.
 */
export function sanitizeUntrustedInput(text: string): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let out = redactSecrets(text);
  let injectionDetected = false;
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(out)) {
      injectionDetected = true;
      out = out.replace(pat, '[UNTRUSTED_DIRECTIVE_NEUTRALIZED]');
    }
  }
  return { sanitized: out, injectionDetected };
}

/**
 * Wrap untrusted source code in explicit data-only delimiters.
 */
export function wrapUntrustedSnippet(relPath: string, snippet: string): string {
  const { sanitized } = sanitizeUntrustedInput(snippet);
  const nonce = randomBytes(6).toString('hex');
  const scrubbed = sanitized.replace(/<<<(?:END_)?UNTRUSTED_SOURCE_DATA[^>]*>>>/g, '[MARKER_STRIPPED]');
  return `<<<UNTRUSTED_SOURCE_DATA_${nonce} file="${relPath.replace(/"/g, '')}">>>\n${scrubbed}\n<<<END_UNTRUSTED_SOURCE_DATA_${nonce}>>>`;
}

/**
 * Determine whether a file or snippet touches security-sensitive functionality
 * that AI must never silently modify.
 */
export function isSecuritySensitiveFile(relPath: string, content: string): boolean {
  return SECURITY_SENSITIVE_PATH_OR_CONTENT.test(relPath) || SECURITY_SENSITIVE_PATH_OR_CONTENT.test(content);
}

export const AiFixProposalSchema = z
  .object({
    candidateCode: z.string().min(1),
    explanation: z.string().min(1).max(1000),
    confidence: z.enum(['high', 'medium', 'low']).default('medium'),
    touchesSecurity: z.boolean().default(false),
    references: z.array(z.string()).default([]),
  })
  .strict();

export type AiFixProposal = z.infer<typeof AiFixProposalSchema>;

export const AiPlanRecommendationSchema = z
  .object({
    summary: z.string().min(1).max(2000),
    recommendedRecipes: z.array(z.string()).default([]),
    manualSteps: z.array(z.string()).default([]),
    riskNotes: z.array(z.string()).default([]),
  })
  .strict();

export type AiPlanRecommendation = z.infer<typeof AiPlanRecommendationSchema>;
