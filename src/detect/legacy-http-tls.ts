import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf, staticString } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface LegacyHttpTlsFinding {
  line: number;
  col: number;
  target: string;
  confidence: Confidence;
  reason: 'legacy-http-client' | 'weak-tls-protocol' | 'tls-reject-unauthorized-false';
}

const LEGACY_HTTP_CLIENTS = new Set(['request', 'request-promise', 'request-promise-native', 'node-fetch']);
const WEAK_PROTOCOLS = new Set(['SSLv2_method', 'SSLv3_method', 'TLSv1_method', 'TLSv1_1_method']);

/**
 * Pure AST detector for legacy HTTP client libraries (`request`, `node-fetch`) and weak TLS
 * options (`secureProtocol`, `rejectUnauthorized: false`). Adapted from OpenRewrite rewrite-okhttp / rewrite-netty.
 */
export function findLegacyHttpAndTls(sf: SourceFile): LegacyHttpTlsFinding[] {
  const findings: LegacyHttpTlsFinding[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (!LEGACY_HTTP_CLIENTS.has(spec)) continue;
    const { line, column } = sf.getLineAndColumnAtPos(imp.getStart());
    findings.push({
      line,
      col: column,
      target: spec,
      confidence: 'SAFE',
      reason: 'legacy-http-client',
    });
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require') continue;
    if (declarationsOf(callee).length > 0) continue;

    const args = call.getArguments();
    if (args.length !== 1) continue;
    const spec = staticString(args[0]);
    if (!spec || !LEGACY_HTTP_CLIENTS.has(spec)) continue;

    const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
    findings.push({
      line,
      col: column,
      target: spec,
      confidence: 'SAFE',
      reason: 'legacy-http-client',
    });
  }

  for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
    const key = prop.getName();
    const init = prop.getInitializer();
    if (!init) continue;

    if (key === 'secureProtocol') {
      const val = staticString(init);
      if (val && WEAK_PROTOCOLS.has(val)) {
        const { line, column } = sf.getLineAndColumnAtPos(prop.getStart());
        findings.push({
          line,
          col: column,
          target: val,
          confidence: 'REVIEW',
          reason: 'weak-tls-protocol',
        });
      }
    } else if (key === 'rejectUnauthorized' && init.getKind() === SyntaxKind.FalseKeyword) {
      const { line, column } = sf.getLineAndColumnAtPos(prop.getStart());
      findings.push({
        line,
        col: column,
        target: 'rejectUnauthorized: false',
        confidence: 'REVIEW',
        reason: 'tls-reject-unauthorized-false',
      });
    }
  }

  return findings.sort((a, b) => a.line - b.line || a.col - b.col);
}
