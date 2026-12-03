import { SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function modernizeOctalEscapesInString(raw: string): string {
  return raw.replace(
    /\\([0-3][0-7]{0,2}|[4-7][0-7]?|[\s\S])/g,
    (escape: string, body: string, offset: number) => {
      if (!/^[0-7]/.test(body) || (body === '0' && !/[0-7]/.test(raw[offset + 2] ?? ''))) {
        return escape;
      }
      const code = parseInt(body, 8);
      return `\\x${code.toString(16).padStart(2, '0')}`;
    },
  );
}

export function analyseModernizeOctalEscapeSequences(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const lit of sf.getDescendantsOfKind(SyntaxKind.StringLiteral)) {
    const raw = lit.getText();
    const updated = modernizeOctalEscapesInString(raw);
    if (updated === raw) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'legacy-octal-escape-sequence',
      startLine: sf.getLineAndColumnAtPos(lit.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(lit.getEnd()).line,
      edits: [{ start: lit.getStart(), end: lit.getEnd(), text: updated }],
    });
  }

  return sites;
}

export const modernizeOctalEscapeSequencesRecipe = defineRecipe(
  {
    id: 'nexus.modernize-octal-escape-sequences',
    description:
      'Convert legacy octal escape sequences in string literals (e.g. \\123) to hex escape sequences (\\x53) (adapted from OpenRewrite ModernizeOctalEscapeSequences).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseModernizeOctalEscapeSequences,
);
