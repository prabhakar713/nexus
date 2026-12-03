import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { norm, resolveExpression } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface LegacyCryptoFinding {
  line: number;
  col: number;
  member: string;
  confidence: Confidence;
  reason: 'legacy-node-crypto-api';
}

const LEGACY_CRYPTO_MEMBERS = new Set([
  'createCipher',
  'createDecipher',
  'pseudoRandomBytes',
  'fips',
  'DEFAULT_ENCODING',
]);

/**
 * Binding-aware AST detector for removed/deprecated `node:crypto` APIs across Node 14–24.
 * Adapted from OpenRewrite rewrite-migrate-java (`bouncycastle-jdk18on`).
 */
export function findLegacyCryptoApis(sf: SourceFile): LegacyCryptoFinding[] {
  const findings: LegacyCryptoFinding[] = [];

  for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const member = prop.getName();
    if (!LEGACY_CRYPTO_MEMBERS.has(member)) continue;

    const res = resolveExpression(prop.getExpression());
    if (res.kind === 'module' && norm(res.ref.module) === 'crypto' && res.ref.imported === null) {
      const { line, column } = sf.getLineAndColumnAtPos(prop.getStart());
      findings.push({
        line,
        col: column,
        member,
        confidence: res.ref.confidence,
        reason: 'legacy-node-crypto-api',
      });
    }
  }

  return findings.sort((a, b) => a.line - b.line || a.col - b.col);
}
