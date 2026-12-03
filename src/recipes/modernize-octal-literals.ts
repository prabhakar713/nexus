import { SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

const LEGACY_OCTAL_RE = /^0([0-7]+)$/;

export function analyseModernizeOctalLiterals(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const lit of sf.getDescendantsOfKind(SyntaxKind.NumericLiteral)) {
    const raw = lit.getText();
    const match = LEGACY_OCTAL_RE.exec(raw);
    if (!match) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'legacy-octal-literal',
      startLine: sf.getLineAndColumnAtPos(lit.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(lit.getEnd()).line,
      edits: [{ start: lit.getStart(), end: lit.getEnd(), text: `0o${match[1]}` }],
    });
  }

  return sites;
}

export const modernizeOctalLiteralsRecipe = defineRecipe(
  {
    id: 'nexus.modernize-octal-literals',
    description:
      'Convert legacy octal numeric literals (0777) to ES6 0o777 syntax (adapted from OpenRewrite ModernizeOctalLiterals). Required for ESM / strict mode.',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseModernizeOctalLiterals,
);
