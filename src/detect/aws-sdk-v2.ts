import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf, staticString } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface AwsSdkV2Finding {
  line: number;
  col: number;
  specifier: string;
  suggestedPackage: string;
  confidence: Confidence;
  reason: 'aws-sdk-v2-usage';
}

function suggestV3Package(specifier: string): string | null {
  if (specifier === 'aws-sdk') return '@aws-sdk/client-*';
  const m = /^aws-sdk\/clients\/([a-z0-9_-]+)$/i.exec(specifier);
  if (m) return `@aws-sdk/client-${m[1]!.toLowerCase()}`;
  if (specifier.startsWith('aws-sdk/')) return '@aws-sdk/client-*';
  return null;
}

/**
 * Pure AST detector for legacy `aws-sdk` (v2) imports and `require()` calls.
 * Adapted from OpenRewrite rewrite-third-party (`org.openrewrite.aws.sdk`).
 */
export function findAwsSdkV2Usage(sf: SourceFile): AwsSdkV2Finding[] {
  const findings: AwsSdkV2Finding[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    const suggested = suggestV3Package(spec);
    if (!suggested) continue;
    const { line, column } = sf.getLineAndColumnAtPos(imp.getStart());
    findings.push({
      line,
      col: column,
      specifier: spec,
      suggestedPackage: suggested,
      confidence: 'SAFE',
      reason: 'aws-sdk-v2-usage',
    });
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require') continue;
    if (declarationsOf(callee).length > 0) continue;

    const args = call.getArguments();
    if (args.length !== 1) continue;
    const spec = staticString(args[0]);
    if (!spec) continue;
    const suggested = suggestV3Package(spec);
    if (!suggested) continue;

    const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
    findings.push({
      line,
      col: column,
      specifier: spec,
      suggestedPackage: suggested,
      confidence: 'SAFE',
      reason: 'aws-sdk-v2-usage',
    });
  }

  return findings.sort((a, b) => a.line - b.line || a.col - b.col);
}
