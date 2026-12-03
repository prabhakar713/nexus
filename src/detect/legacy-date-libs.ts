import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf, staticString } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface LegacyDateLibFinding {
  line: number;
  col: number;
  specifier: string;
  suggestedPackage: string;
  confidence: Confidence;
  reason: 'legacy-moment-library';
}

const LEGACY_DATE_LIBS = new Set(['moment', 'moment-timezone']);

/**
 * Pure AST detector for legacy `moment` / `moment-timezone` imports and `require()` calls.
 * Adapted from OpenRewrite rewrite-joda (`no-joda-time`).
 */
export function findLegacyDateLibraries(sf: SourceFile): LegacyDateLibFinding[] {
  const findings: LegacyDateLibFinding[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (!LEGACY_DATE_LIBS.has(spec)) continue;
    const { line, column } = sf.getLineAndColumnAtPos(imp.getStart());
    findings.push({
      line,
      col: column,
      specifier: spec,
      suggestedPackage: 'luxon / dayjs / date-fns',
      confidence: 'SAFE',
      reason: 'legacy-moment-library',
    });
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require') continue;
    if (declarationsOf(callee).length > 0) continue;

    const args = call.getArguments();
    if (args.length !== 1) continue;
    const spec = staticString(args[0]);
    if (!spec || !LEGACY_DATE_LIBS.has(spec)) continue;

    const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
    findings.push({
      line,
      col: column,
      specifier: spec,
      suggestedPackage: 'luxon / dayjs / date-fns',
      confidence: 'SAFE',
      reason: 'legacy-moment-library',
    });
  }

  return findings.sort((a, b) => a.line - b.line || a.col - b.col);
}
