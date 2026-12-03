import { SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

export function analyseExportAssignmentToExportDefault(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const exp of sf.getDescendantsOfKind(SyntaxKind.ExportAssignment)) {
    if (!exp.isExportEquals()) continue;
    const eqToken = exp.getFirstChildByKind(SyntaxKind.EqualsToken);
    if (!eqToken) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'ts-export-equals-to-export-default',
      startLine: sf.getLineAndColumnAtPos(exp.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(exp.getEnd()).line,
      edits: [{ start: eqToken.getStart(), end: eqToken.getEnd(), text: 'default' }],
    });
  }

  return sites;
}

export const exportAssignmentToExportDefaultRecipe = defineRecipe(
  {
    id: 'nexus.export-assignment-to-export-default',
    description:
      'Convert TypeScript `export = <expr>` to ESM `export default <expr>` (adapted from OpenRewrite ExportAssignmentToExportDefault).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseExportAssignmentToExportDefault,
);
