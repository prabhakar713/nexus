/**
 * Audited Inline Suppression Ledger (Phase 9).
 *
 * Honors `// nexus-ignore <ruleId> -- <reason>` or `/* nexus-ignore <ruleId> -- <reason> *\/`
 * on the finding line or immediately preceding line, recording every suppression in a
 * deterministic ledger instead of silently dropping findings.
 */
import path from 'node:path';
import type { Finding } from '../detect/index.js';
import { readSourceFile } from './files.js';

export interface SuppressedFinding {
  file: string;
  line: number;
  ruleId: string;
  reason: string;
  suppressionLine: number;
}

const LINE_COMMENT_RE = /\/\/\s*nexus-ignore\s+(NX-R\d+)\s+--\s+(.+)$/;
const BLOCK_COMMENT_RE = /\/\*\s*nexus-ignore\s+(NX-R\d+)\s+--\s+(.+?)\s*\*\//;

function matchSuppression(lineText: string, ruleId: string): string | null {
  const m1 = LINE_COMMENT_RE.exec(lineText);
  if (m1 && m1[1] === ruleId && m1[2]?.trim()) return m1[2].trim();
  const m2 = BLOCK_COMMENT_RE.exec(lineText);
  if (m2 && m2[1] === ruleId && m2[2]?.trim()) return m2[2].trim();
  return null;
}

export function applyInlineSuppressions(
  rootDir: string,
  findings: Finding[],
): { active: Finding[]; suppressed: SuppressedFinding[] } {
  const absRoot = path.resolve(rootDir);
  const linesCache = new Map<string, string[] | null>();
  const active: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];

  for (const f of findings) {
    let lines = linesCache.get(f.file);
    if (lines === undefined) {
      try {
        const read = readSourceFile(path.join(absRoot, f.file));
        lines = read.status === 'ok' ? read.text.split(/\r?\n/) : null;
      } catch {
        lines = null;
      }
      linesCache.set(f.file, lines);
    }

    if (!lines || f.line < 1 || f.line > lines.length) {
      active.push(f);
      continue;
    }

    const sameLineReason = matchSuppression(lines[f.line - 1]!, f.ruleId);
    if (sameLineReason) {
      suppressed.push({
        file: f.file,
        line: f.line,
        ruleId: f.ruleId,
        reason: sameLineReason,
        suppressionLine: f.line,
      });
      continue;
    }

    if (f.line >= 2) {
      const prevLineReason = matchSuppression(lines[f.line - 2]!, f.ruleId);
      if (prevLineReason) {
        suppressed.push({
          file: f.file,
          line: f.line,
          ruleId: f.ruleId,
          reason: prevLineReason,
          suppressionLine: f.line - 1,
        });
        continue;
      }
    }

    active.push(f);
  }

  return { active, suppressed };
}
