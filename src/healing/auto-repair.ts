/**
 * Safe Bounded Automatic Repair (Prompt 9 Section 9).
 *
 * Generates deterministic, reversible candidate repairs for known safe migration
 * failures and validates every candidate through validateTransformation() before acceptance.
 */

import { validateTransformation } from './validator.js';

export type RepairCode = 'process-assert-no-binding' | 'duplicate-semicolon';

export interface AutoRepairResult {
  schema: 1;
  repaired: boolean;
  code: RepairCode;
  explanation: string;
  text: string;
  requiresApproval: boolean;
}

function insertImportPreservingHeader(sourceText: string, importLine: string): string {
  const lines = sourceText.split('\n');
  let insertAt = 0;
  if (lines[0]?.startsWith('#!')) insertAt = 1;
  while (
    insertAt < lines.length &&
    (/^\s*['"]use strict['"]\s*;?\s*$/.test(lines[insertAt]!) || /^\s*\/\//.test(lines[insertAt]!))
  ) {
    insertAt++;
  }
  lines.splice(insertAt, 0, importLine.trimEnd());
  return lines.join('\n');
}

export function attemptSafeRepair(filePath: string, sourceText: string, code: RepairCode): AutoRepairResult {
  let candidate = sourceText;
  let explanation = '';

  if (code === 'process-assert-no-binding') {
    if (!/from\s+['"](?:node:)?assert['"]|require\s*\(\s*['"](?:node:)?assert['"]\s*\)/.test(sourceText)) {
      const isEsm = /\bimport\s+/.test(sourceText) || /\bexport\s+/.test(sourceText);
      const importLine = isEsm ? `import assert from 'node:assert';\n` : `const assert = require('node:assert');\n`;
      const rewritten = sourceText.replace(/\bprocess\.assert\s*\(/g, 'assert.ok(');
      candidate = insertImportPreservingHeader(rewritten, importLine);
      explanation = 'Added node:assert binding (preserving shebang/header) and rewrote process.assert(...) to assert.ok(...).';
    }
  } else if (code === 'duplicate-semicolon') {
    candidate = sourceText.replace(/;;\s*$/gm, ';');
    explanation = 'Removed duplicate trailing semicolons introduced by chained edits.';
  }

  if (candidate === sourceText) {
    return { schema: 1, repaired: false, code, explanation: 'No deterministic repair applicable.', text: sourceText, requiresApproval: false };
  }

  const checked = validateTransformation(filePath, sourceText, candidate);
  if (!checked.valid) {
    return {
      schema: 1,
      repaired: false,
      code,
      explanation: `Candidate repair failed validation and was rejected: ${checked.syntaxErrors[0] ?? checked.semanticWarnings[0] ?? 'unknown'}`,
      text: sourceText,
      requiresApproval: true,
    };
  }

  return {
    schema: 1,
    repaired: true,
    code,
    explanation,
    text: checked.resultingText,
    requiresApproval: false,
  };
}
